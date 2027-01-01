/*
 * BEAST2 internal shared declarations.
 *
 * This header is private to the beast2 implementation and is not part of
 * the public east/serialization.h API.  It exposes shared helpers,
 * structs, and constants used across the beast2 .c source files.
 */

#ifndef BEAST2_INTERNAL_H
#define BEAST2_INTERNAL_H

#include "east/serialization.h"
#include "../binary_utils.h"
#include "east/checked.h"
#include "east/types.h"
#include "east/values.h"
#include "east/compiler.h"
#include "east/type_of_type.h"
#include "east/env.h"
#include "east/ir.h"
#include "east/builtins.h"
#include "../../stack_guard.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* ================================================================== */
/*  Tag bytes (defined in tags.c)                                      */
/* ================================================================== */

#define BEAST2_TAG_NULL 0x00
#define BEAST2_TAG_STRING 0x01
#define BEAST2_TAG_INTEGER 0x02
#define BEAST2_TAG_FLOAT 0x03
#define BEAST2_TAG_BOOLEAN 0x04
#define BEAST2_TAG_DATETIME 0x05
#define BEAST2_TAG_BLOB 0x06
#define BEAST2_TAG_NEVER 0x07
#define BEAST2_TAG_VARIANT 0x08
#define BEAST2_TAG_STRUCT 0x09
#define BEAST2_TAG_ARRAY 0x0A
#define BEAST2_TAG_DICT 0x0B
#define BEAST2_TAG_SET 0x0C
#define BEAST2_TAG_REF 0x0D
#define BEAST2_TAG_VECTOR 0x0E
#define BEAST2_TAG_MATRIX 0x0F
#define BEAST2_TAG_FUNCTION 0x10
#define BEAST2_TAG_ASYNC_FN 0x11
#define BEAST2_TAG_RECURSIVE 0x12

/* Map EastTypeKind → tag byte */
extern const uint8_t BEAST2_TAG_FOR_KIND[];

/* Magic bytes for the beast2 container family (v4 = version byte 0x04) */
extern const uint8_t BEAST2_MAGIC[8];
/* v5 container magic (version byte 0x05) and v5 footer magic (0xF5) */
extern const uint8_t BEAST2_MAGIC_V5[8];
extern const uint8_t BEAST2_FOOTER_MAGIC_V5[8];

/* Maximum recursion depth over untrusted input: a decoded value's nesting
 * (Struct/Variant/Recursive may nest arbitrarily deep), the delivery walker's,
 * and how deep a walk over a type a blob's type table spells can go. */
#define BEAST2_MAX_DEPTH 8192

/* The refusal of a value nested past BEAST2_MAX_DEPTH, or past what the
 * thread's stack holds: BEAST2_MAX_DEPTH levels are more than some stacks
 * hold, so a decoder also stops where an East call would be refused
 * (stack_guard.h), as TypeScript's decoder stops where its own stack is
 * spent. A Struct that holds itself nests at no cost in bytes. */
#define BEAST2_TOO_DEEP_MSG "beast2: the value is nested too deeply to decode"

/* An encoder refuses a value where the decoders would, so whatever is written
 * can be read (#2106), and where the thread's stack is spent. It counts its
 * levels as they do, but may be handed an element of a collection on its own,
 * which is read back a level or two further in, under its root: its bound is
 * that much nearer. */
#define BEAST2_MAX_ENCODE_DEPTH (BEAST2_MAX_DEPTH - 8)
#define BEAST2_TOO_DEEP_TO_ENCODE_MSG "beast2: the value is nested too deeply to encode"

/* ================================================================== */
/*  Version-specific container entry points                             */
/*  (public east_beast2_* names dispatch on the magic in full.c)        */
/* ================================================================== */

/* v4 — globally-sectioned container (v4/container.c). `frozen` brands every
 * constructed container/Ref/Vector/Matrix at construction (task-input
 * decodes). */
ByteBuffer *east_beast2_v4_encode_full(EastValue *value, EastType *type);
EastValue *east_beast2_v4_decode_full(const uint8_t *data, size_t len, EastType *type, bool frozen);
EastValue *east_beast2_v4_decode_auto(const uint8_t *data, size_t len);
IRNode *east_beast2_v4_decode_ir(const uint8_t *data, size_t len, EastValue **ir_value_out,
                                 EastSourceMap **source_map_out);
EastType *east_beast2_v4_extract_type(const uint8_t *data, size_t len);

/* v5 — segment-terminated record stream (v5/container.c) */
EastValue *east_beast2_v5_decode_full(const uint8_t *data, size_t len, EastType *type, bool frozen);
EastValue *east_beast2_v5_decode_auto(const uint8_t *data, size_t len);
IRNode *east_beast2_v5_decode_ir(const uint8_t *data, size_t len, EastValue **ir_value_out,
                                 EastSourceMap **source_map_out);
EastType *east_beast2_v5_extract_type(const uint8_t *data, size_t len);

/* ================================================================== */
/*  Shared low-level helpers                                            */
/* ================================================================== */

/* Whether a blob whose header names `wire` may be decoded as `asked` (full.c).
 * The body is read by `asked`, and a variant's tag is its case's position, so
 * `wire` must be `asked` or a subtype of it, as East's subtyping has it, whose
 * tags line up: it may differ only where a variant of `asked` has further
 * cases after all of `wire`'s, or where `wire` is Never, which no value has.
 * A collection's element types must be the asked ones, as East's subtyping
 * holds them, and so must a function's signature; recursive types compare up
 * to renaming. False posts "beast2: cannot decode a blob of type <wire> as
 * <asked>", the other runtimes' words. */
bool b2_decode_type_matches(EastType *wire, EastType *asked);

/* The id of the recursive type whose type table has the SHA-256 `digest` —
 * the digest's first 62 bits — registered against it for this process, as
 * TypeScript's recursiveIdFromDigest registers one (type_table.c). -1, the
 * refusal posted, when another digest registered here has that id, in
 * TypeScript's words, or when memory to register it cannot be had. Cleared
 * with the type registry. */
int64_t b2_recursive_id_of_digest(const uint8_t digest[32]);

/* Read a varint-prefixed string, returning malloc'd string and setting *out_len */
char *b2_read_string_varint(const uint8_t *data, size_t len, size_t *offset, size_t *out_len);
/* The same read without the copy: a pointer to the string's bytes inside
 * `data` (valid while `data` is), its length in *out_len, the offset
 * advanced past it. NULL on a truncated length or body. The value
 * constructors copy what they keep, so a decoder needs no copy of its own. */
const uint8_t *b2_read_string_view(const uint8_t *data, size_t len, size_t *offset,
                                   size_t *out_len);

/* Fibonacci hashing — good distribution for pointer values */
static inline uint32_t b2_hash_ptr(uintptr_t p)
{
    p ^= p >> 16;
    p *= 0x45d9f3b;
    p ^= p >> 16;
    return (uint32_t)p;
}

/* Little-endian float64 helpers */
void b2_write_float64_le(ByteBuffer *buf, double val);
double b2_read_float64_le(const uint8_t *data, size_t *offset);

/* A Struct's answer to b2_type_is_zero_width (tags.c): worked out once per
 * type, without recursion, and kept until the type registry is cleared;
 * false when memory for that cannot be had. */
bool b2_struct_is_zero_width(const EastType *type);
/* Forgets b2_struct_is_zero_width's answers (called with the type registry's
 * clear, which frees the types they name). */
void b2_zero_width_memo_clear(void);

/* True when a value of `type` encodes to ZERO bytes (Null, Never, and
 * structs built only from those). Container decoders bound a declared
 * element count by the bytes remaining — "every element costs >= 1 byte" —
 * which is false for these types and would reject a legitimate blob
 * (e.g. Array<Null>, which TS encodes and decodes happily). Answered in
 * place for every kind but a Struct, so the check a container makes costs a
 * comparison or two. */
static inline bool b2_type_is_zero_width(const EastType *type)
{
    if (!type) return false;
    if (type->kind == EAST_TYPE_NULL || type->kind == EAST_TYPE_NEVER) return true;
    return type->kind == EAST_TYPE_STRUCT && b2_struct_is_zero_width(type);
}

/* The most elements one container of zero-width elements holds, in all its
 * runs together — TypeScript's BEAST2_ZERO_WIDTH_MAX (v5/canonical.ts), which
 * every reader applies: such an element costs no bytes, so the bytes left
 * bound nothing. */
#define BEAST2_MAX_ZERO_WIDTH_ELEMS ((uint64_t)1 << 28)

/* Whether the elements of a container of `container_type` encode to no bytes:
 * an Array's or Set's element type, or a Dict's key AND value types. */
static inline bool b2_container_elements_zero_width(const EastType *container_type)
{
    if (!container_type) return false;
    if (container_type->kind == EAST_TYPE_DICT)
        return b2_type_is_zero_width(container_type->data.dict.key) &&
               b2_type_is_zero_width(container_type->data.dict.value);
    if (container_type->kind == EAST_TYPE_ARRAY || container_type->kind == EAST_TYPE_SET)
        return b2_type_is_zero_width(container_type->data.element);
    return false;
}

/* Is a declared element `count` plausible given `bytes_remaining`?  Non-empty
 * element types cost >= 1 byte each; zero-width ones cost nothing, so they
 * fall back to the absolute cap above. */
static inline bool b2_count_within_bounds(uint64_t count, const EastType *elem_type,
                                          size_t bytes_remaining)
{
    /* Within both bounds, as almost every count is: which applies is moot. */
    if (count <= (uint64_t)bytes_remaining && count <= BEAST2_MAX_ZERO_WIDTH_ELEMS) return true;
    if (b2_type_is_zero_width(elem_type)) return count <= BEAST2_MAX_ZERO_WIDTH_ELEMS;
    return count <= (uint64_t)bytes_remaining;
}

/* The same bound for a whole container type: a pair of a Dict costs no bytes
 * only when its key and its value both cost none. Every site that reads a v5
 * segment count must use this — the root segment loop and the streaming
 * reader as much as the nested-value decoder, since a root Array<Null> reaches
 * only the first of those. */
static inline bool b2_container_count_within_bounds(uint64_t count, const EastType *container_type,
                                                    size_t bytes_remaining)
{
    /* Within both bounds, as almost every count is: which applies is moot. */
    if (count <= (uint64_t)bytes_remaining && count <= BEAST2_MAX_ZERO_WIDTH_ELEMS) return true;
    if (!container_type) return count <= (uint64_t)bytes_remaining;
    if (b2_container_elements_zero_width(container_type))
        return count <= BEAST2_MAX_ZERO_WIDTH_ELEMS;
    return count <= (uint64_t)bytes_remaining;
}

/* Copies the `n` Boolean bytes of a Vector or Matrix into its storage, each
 * stored as 0 or 1: a byte that is not 0 is true, as a lone Boolean's is (and
 * as TypeScript reads one), so no decoded Boolean holds any other byte. Every
 * writer writes 0 or 1, which one vectorised read of the bytes finds; the
 * copy is then a plain one, and only bytes some other writer left are
 * rewritten one by one. */
static inline void b2_read_booleans(bool *dst, const uint8_t *src, size_t n)
{
    uint8_t seen = 0;
    for (size_t i = 0; i < n; i++)
        seen |= src[i];
    if (seen <= 1) {
        if (n) memcpy(dst, src, n);
        return;
    }
    for (size_t i = 0; i < n; i++)
        dst[i] = src[i] != 0;
}

/* Whether a container decoded as `held` may stand where `wanted` is expected:
 * the same interned type — one pointer comparison, as almost always — or,
 * for two pointers to one type (a recursive type named apart), equal by
 * structure. */
static inline bool b2_same_type(EastType *held, EastType *wanted)
{
    return held == wanted || (held && wanted && east_type_equal(held, wanted));
}

/* Whether the IR value a decoded function carries is one a function value
 * can be made from: the Function node (the AsyncFunction node when `async`)
 * whose captures and parameters are each a Variable node. On success sets
 * *captures and *parameters to its two arrays (borrowed). False, with the
 * refusal posted, for anything else — before any field of it is used. */
bool b2_function_ir_parts(EastValue *ir_value, bool async, EastValue **captures,
                          EastValue **parameters);
/* A Variable node's name and its type value (borrowed); the node is one
 * b2_function_ir_parts accepted. */
const char *b2_variable_name(EastValue *variable);
EastValue *b2_variable_type(EastValue *variable);

/* Reads a value of `type` at data[*offset]: the decoder a closure's captures
 * are read by, with its context. */
typedef EastValue *(*B2CaptureReader)(const uint8_t *data, size_t len, size_t *offset,
                                      EastType *type, void *ctx);

/* The function value of a closure whose IR, `ir_value`, has been read — its
 * reference taken, and released when no function is made. The IR must be one
 * b2_function_ir_parts accepts (`async` for an AsyncFunction); then comes the
 * capture count at data[*offset], which must be the IR's, and each capture's
 * value, read by `read` as its variable's type and bound by its name. The
 * function resolves its loc_ids against `sm`, holding its own reference. One
 * read `frozen` assigns no variable it captured (EAST_FROZEN_FUNCTION_MSG).
 * NULL, with the refusal posted, for an IR that is no function's, a count
 * that is not its own, or memory that cannot be had — `bind_failed` the words
 * for a capture that could not be bound. The v4 and v5 decoders build every
 * closure through this (tags.c). */
EastValue *b2_decode_closure(EastValue *ir_value, bool async, const uint8_t *data, size_t len,
                             size_t *offset, B2CaptureReader read, void *ctx, bool frozen,
                             EastSourceMap *sm, const char *bind_failed);

/* ================================================================== */
/*  String Table (string_table.c)                                       */
/* ================================================================== */

typedef struct {
    uint32_t hash; /* 0 = empty slot */
    size_t idx;
} Beast2StrEncSlot;

typedef struct {
    Beast2StrEncSlot *slots;
    int mask;
    int count;
    /* Ordered list for serialization */
    char **strings;
    size_t *lens;
    size_t ordered_count;
    size_t ordered_cap;
    /* Memory could not be had for a string or the table: what the table
     * writes is short, and the encode that built it fails. */
    bool failed;
} Beast2StringTableEnc;

typedef struct {
    char **strings;
    size_t *lens;
    size_t count;
    /* The section did not read, or its strings did not fill it: the table
     * is empty, and the decode that read it fails. */
    bool failed;
} Beast2StringTableDec;

void string_table_enc_init(Beast2StringTableEnc *t);
void string_table_enc_free(Beast2StringTableEnc *t);
size_t string_table_enc_add(Beast2StringTableEnc *t, const char *str, size_t len);
void write_string_table_section(Beast2StringTableEnc *t, ByteBuffer *buf);
/* Reads the string table section; an empty table marked failed, *offset at
 * len, when the section does not read or its strings do not fill it. */
Beast2StringTableDec read_string_table_section(const uint8_t *data, size_t len, size_t *offset);
void string_table_dec_free(Beast2StringTableDec *t);

/* ================================================================== */
/*  Flat Type Table (type_table.c)                                      */
/* ================================================================== */

typedef struct {
    uint8_t tag;
    uint8_t *params; /* varint-encoded parameters, or NULL for primitives */
    size_t params_len;
} Beast2FlatEntry;

typedef struct {
    uintptr_t key; /* EastType* or EastValue* pointer, 0 = empty */
    size_t idx;
} Beast2PtrSlot;

typedef struct {
    Beast2FlatEntry *entries;
    size_t count;
    size_t capacity;
    /* EastType* → index hash map (pointer identity, a memo over the walk) */
    Beast2PtrSlot *et_map;
    int et_map_mask;
    int et_map_count;
    /* EastValue* → index hash map (pointer identity, fast path for ETV) */
    Beast2PtrSlot *etv_map;
    int etv_map_mask;
    int etv_map_count;
    /* Entry bytes (tag + params) → index: the same bytes are the same wire
     * node, so a type reached twice is one entry (#770). key = hash | 1. */
    Beast2PtrSlot *content_map;
    int content_map_mask;
    int content_map_count;
    /* Committed Recursive wrappers: two wrappers structurally equal under
     * east_type_equal are one entry, whatever their pointers. */
    EastType **wrappers;
    size_t *wrapper_idx;
    size_t wrapper_count;
    size_t wrapper_cap;
    /* Memory could not be had for an entry or a map: the table is short, and
     * whatever writes it fails (write_type_table_section and the encoders
     * check it). */
    bool failed;
} Beast2FlatTypeTable;

typedef struct {
    EastType *root_type;
    EastType **types;        /* reconstructed EastType* array (retained) */
    EastValue **type_values; /* EastValue* via east_type_to_value (retained, for IR restore) */
    size_t count;
} TypeTableResult;

/* A table that could not be built leaves t->failed set (flat_tt_init included,
 * whose maps are then absent): every other call is then a no-op answering 0,
 * and write_type_table_section writes nothing. */
void flat_tt_init(Beast2FlatTypeTable *t);
void flat_tt_free(Beast2FlatTypeTable *t);
int flat_tt_et_find(Beast2FlatTypeTable *t, EastType *type);
size_t flat_tt_add_et(Beast2FlatTypeTable *t, EastType *type);
int flat_tt_etv_find(Beast2FlatTypeTable *t, EastValue *val);
size_t flat_tt_add_etv(Beast2FlatTypeTable *t, EastValue *etv);
/* False, with nothing written, when the table failed or memory could not be
 * had for the section. */
bool write_type_table_section(size_t root_idx, Beast2FlatTypeTable *t, ByteBuffer *buf);
TypeTableResult read_type_table_section(const uint8_t *data, size_t len, size_t *offset);
void type_table_result_free(TypeTableResult *r);

/* ================================================================== */
/*  Source Map Section (sourcemap_table.c)                              */
/* ================================================================== */


/* Marks `st` failed, and writes nothing, when memory cannot be had. */
void write_source_map_section(EastSourceMap *sm, Beast2StringTableEnc *st, ByteBuffer *buf);
/* Reads the source map section into *out; false, *out empty and *offset at
 * len, when the section does not read or its stacks do not fill it. */
bool read_source_map_section(const uint8_t *data, size_t len, size_t *offset,
                             Beast2StringTableDec *st, EastSourceMap *out);
void beast2_source_map_free(EastSourceMap *sm);


/* ================================================================== */
/*  Value Table Section (value_table.c)                                 */
/* ================================================================== */

/* Kind tags for value table entries */
#define VT_TAG_ARRAY 0x0A
#define VT_TAG_DICT 0x0B
#define VT_TAG_SET 0x0C
#define VT_TAG_REF 0x0D

typedef struct {
    uint8_t kind;     /* VT_TAG_ARRAY | VT_TAG_SET | VT_TAG_DICT | VT_TAG_REF */
    EastType *type;   /* the mutable container's type */
    EastValue *value; /* the actual value */
} Beast2VTEntry;

typedef struct {
    Beast2VTEntry *entries;
    size_t count;
    size_t capacity;
    /* identity map: EastValue* → index */
    Beast2PtrSlot *map;
    int map_mask;
    int map_count;
    /* The stack the walk that builds the table may use (stack_guard.h). */
    EastStackRoom stack;
    /* Memory could not be had for an entry or the map, or a value nests past
     * the stack (which is posted): the table is short, and the encode that
     * built it fails. */
    bool failed;
} Beast2ValueTable;

void beast2_vt_init(Beast2ValueTable *vt);
void beast2_vt_free(Beast2ValueTable *vt);
void beast2_vt_walk(Beast2ValueTable *vt, EastValue *value, EastType *type,
                    Beast2FlatTypeTable *tt);
int beast2_vt_find(Beast2ValueTable *vt, EastValue *value);

/* Write value table section — declared after Beast2EncodeCtx (see below) */

/* The value table's rows, read in two passes. Each row is named — by the
 * value stream or by another row — only as the type it is: its kind, and its
 * element (key, value, inner) types. */
typedef struct {
    EastValue **values; /* the containers by row, each holding the table's reference */
    uint8_t *kinds;     /* each row's kind tag (VT_TAG_*) */
    EastType **first;   /* an Array's or Set's element, a Dict's key, a Ref's inner type */
    EastType **second;  /* a Dict's value type */
    uint8_t *named;     /* how a row was named so far: 0 not yet, 1 as a value, 2 as a key */
    size_t count;
} Beast2MutableValues;

/* Reads the value table section into a fresh table in *out — an empty one
 * (count 0) when the section holds none. False, *out empty and *offset at
 * len, when the section does not read, its rows do not fill it, or a row
 * does not fill its entry. */
bool read_value_table_section(const uint8_t *data, size_t len, size_t *offset, EastType **types,
                              size_t type_count, Beast2StringTableDec *st, bool frozen,
                              Beast2MutableValues *out);
/* Releases the table's reference to every row and frees the table. */
void beast2_mutable_values_free(Beast2MutableValues *mv);

/* ================================================================== */
/*  Backreference / Encode-Decode Contexts (backref.c)                  */
/* ================================================================== */

typedef struct {
    /* v2 flat type table (NULL if v1 mode) */
    Beast2FlatTypeTable *flat_type_table;
    /* v2 string table (NULL if headerless/v1 mode) */
    Beast2StringTableEnc *string_table;
    /* v4 value table for mutable container indexing (NULL if not v4) */
    Beast2ValueTable *value_table;
    /* v4 source map discovered from function value during encode (NULL initially) */
    EastSourceMap *source_map;
    /* How deep the encode is in the value, and the stack it may use: held to
     * BEAST2_MAX_ENCODE_DEPTH and to stack_guard.h's room. */
    int depth;
    EastStackRoom stack;
    bool failed; /* an error has been posted: nothing more is written */
} Beast2EncodeCtx;

/* Write value table section (needs Beast2EncodeCtx). Marks `vt` failed, and
 * writes nothing, when memory cannot be had. */
void write_value_table_section(Beast2ValueTable *vt, Beast2EncodeCtx *ctx, ByteBuffer *buf);

/* Value dedup: identical byte ranges (under the same type) produce the same
 * EastValue pointer.  This enables O(1) pointer-equality caching downstream
 * (e.g. TypeCache in type_of_type.c). */
typedef struct {
    uint64_t hash; /* 0 = empty slot */
    size_t byte_start;
    size_t byte_len;
    EastType *type;
    EastValue *value;
} Beast2DedupSlot;

typedef struct {
    /* Struct/Variant value dedup */
    Beast2DedupSlot *dedup_slots;
    int dedup_mask;
    int dedup_count;
    /* Profiling counters (always present, negligible cost) */
    int dedup_hits;
    int dedup_misses;
    size_t dedup_bytes_hashed;
    /* Global type table for IR decoding (NULL if not used) */
    EastType **global_types;
    size_t global_type_table_size;
    /* String table for decoding */
    Beast2StringTableDec *string_table;
    /* v4: the value table's rows (NULL when the blob holds none). A row is
     * taken through beast2_take_row, never read directly. */
    Beast2MutableValues *rows;
    /* Above 0 while a Set's element or a Dict's key is read: a row it names
     * is a key's, which must be full before it is inserted and named
     * nowhere else. */
    int key_depth;
    /* The row the value table's second pass is filling: the rows after it
     * are full already. */
    size_t filling;
    /* v4 source map for loc_id resolution */
    EastSourceMap *source_map;
    /* Recursion depth of beast2_decode_value (guards C stack exhaustion
     * on adversarially nested input) */
    int depth;
    /* The stack the decode may use, measured by its first level and again
     * whenever a level stands outside it (stack_guard.h). */
    EastStackRoom stack;
    /* Brand every constructed container/Ref/Vector/Matrix at construction
     * (task-input decodes), those of a function's IR and captures too. */
    bool frozen;
#ifdef BEAST2_PROFILE_DEDUP
    struct {
        EastType *type;
        int hits;
        int misses;
        size_t bytes_hashed;
        double time_us;
    } *type_stats;
    int type_stats_mask;
    int type_stats_count;
#endif
} Beast2DecodeCtx;

void beast2_enc_ctx_init(Beast2EncodeCtx *ctx);
void beast2_enc_ctx_free(Beast2EncodeCtx *ctx);

void beast2_dec_ctx_init(Beast2DecodeCtx *ctx);
void beast2_dec_ctx_free(Beast2DecodeCtx *ctx);

/* The value table's row `idx`, retained, named at a position of `type` (an
 * Array, Set, Dict or Ref type): NULL, with the refusal posted, when there is
 * no such row, the row is not of the position's type, or it is named both as
 * a Set's element or Dict's key and anywhere else, or as a key before it is
 * full (value_table.c). One comparison of interned types per name. */
EastValue *beast2_take_row(Beast2DecodeCtx *ctx, uint64_t idx, EastType *type);

/* ================================================================== */
/*  Dedup helpers (dedup.c)                                             */
/* ================================================================== */

uint64_t hash_byte_range(const uint8_t *data, size_t len, uintptr_t type_ptr);
EastValue *beast2_dedup_find(Beast2DecodeCtx *ctx, uint64_t hash, const uint8_t *data,
                             size_t byte_start, size_t byte_len, EastType *type);
void beast2_dedup_add(Beast2DecodeCtx *ctx, uint64_t hash, size_t byte_start, size_t byte_len,
                      EastType *type, EastValue *value);

#ifdef BEAST2_PROFILE_DEDUP
double beast2_clock_us(void);
void beast2_dedup_print_stats(Beast2DecodeCtx *ctx);
/* Per-type stats helper is header-only via typeof; defined in dedup.c */
#endif

/* ================================================================== */
/*  Value encode/decode (value_encode.c / value_decode.c)               */
/* ================================================================== */

void beast2_encode_value(ByteBuffer *buf, EastValue *value, EastType *type, Beast2EncodeCtx *ctx);
EastValue *beast2_decode_value(const uint8_t *data, size_t len, size_t *offset, EastType *type,
                               Beast2DecodeCtx *ctx);

#endif /* BEAST2_INTERNAL_H */
