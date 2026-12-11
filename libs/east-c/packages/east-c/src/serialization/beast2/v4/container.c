/*  BEAST2 v4 container assembly — the globally-sectioned format.
 *  Public entry points with magic dispatch live in ../full.c.  */
#include "../internal.h"

/*  BEAST2 v4 Full-Format Encode/Decode                               */
/* ================================================================== */

ByteBuffer *east_beast2_v4_encode_full(EastValue *value, EastType *type)
{
    if (!value || !type) return NULL;

    /* The post-encode error check below reads the shared error slot; drain
     * any stale message a caller left unconsumed so it can't be mistaken for
     * an encode failure. */
    free(east_builtin_get_error());

    /* Ensure type system is initialized */
    if (!east_type_type) east_type_of_type_init();

    /* 1. Build flat type table and value table */
    Beast2FlatTypeTable flat_tt;
    flat_tt_init(&flat_tt);
    size_t root_idx = flat_tt_add_et(&flat_tt, type);

    Beast2ValueTable vtable;
    beast2_vt_init(&vtable);
    beast2_vt_walk(&vtable, value, type, &flat_tt);

    /* 2. Encode value table entries FIRST (discovers types and strings) */
    Beast2StringTableEnc string_table;
    string_table_enc_init(&string_table);

    Beast2EncodeCtx ctx;
    beast2_enc_ctx_init(&ctx);
    ctx.flat_type_table = &flat_tt;
    ctx.string_table = &string_table;
    ctx.value_table = &vtable;

    ByteBuffer *vt_buf = byte_buffer_new(256);
    ByteBuffer *value_buf = byte_buffer_new(256);
    ByteBuffer *sm_buf = byte_buffer_new(16);
    ByteBuffer *buf = byte_buffer_new(256);
    bool buffers = vt_buf && value_buf && sm_buf && buf;
    if (buffers) {
        write_value_table_section(&vtable, &ctx, vt_buf);

        /* 3. Encode value stream (mutable containers are varint indices) */
        beast2_encode_value(value_buf, value, type, &ctx);
    }

    /* If encode raised an east error (e.g. malformed variant), bail out early
     * so the caller sees NULL and can read the message via east_builtin_get_error.
     * get_error() consumes the message, so re-post it after cleanup so the
     * Python/CLI caller can still read it. */
    char *saved_err = east_builtin_get_error();
    if (!saved_err && buffers) {
        /* 4. Write source map section (discovered from function values, or empty) */
        EastSourceMap empty_sm = {0};
        EastSourceMap *sm = ctx.source_map ? ctx.source_map : &empty_sm;
        write_source_map_section(sm, &string_table, sm_buf);

        /* 5. Assemble: magic + type_table + string_table + source_map + value_table + value_stream
         */
        byte_buffer_write_bytes(buf, BEAST2_MAGIC, 8);
        write_type_table_section(root_idx, &flat_tt, buf);
        write_string_table_section(&string_table, buf);
        byte_buffer_write_bytes(buf, sm_buf->data, sm_buf->len);
        byte_buffer_write_bytes(buf, vt_buf->data, vt_buf->len);
        byte_buffer_write_bytes(buf, value_buf->data, value_buf->len);
    }
    /* A table or buffer memory could not be had for, or a buffer that could
     * not grow, leaves the blob short: the encode fails rather than return
     * it. */
    bool short_of_memory = !buffers || flat_tt.failed || vtable.failed || string_table.failed ||
                           byte_buffer_failed(vt_buf) || byte_buffer_failed(value_buf) ||
                           byte_buffer_failed(sm_buf) || byte_buffer_failed(buf);

    beast2_enc_ctx_free(&ctx);
    byte_buffer_free(sm_buf);
    byte_buffer_free(vt_buf);
    byte_buffer_free(value_buf);
    flat_tt_free(&flat_tt);
    beast2_vt_free(&vtable);
    string_table_enc_free(&string_table);

    if (saved_err) {
        byte_buffer_free(buf);
        east_builtin_error(saved_err); /* strdups internally */
        free(saved_err);
        return NULL;
    }
    if (short_of_memory) {
        byte_buffer_free(buf);
        east_builtin_error("beast2 v4 encode: out of memory");
        return NULL;
    }
    return buf;
}

/* Read the source-map section into a fresh heap map holding one reference,
 * in *out. Decoded function values take their own reference to it, so the
 * map they resolve against outlives this decode call — the embedded-struct
 * form left every decoded closure pointing into a dead stack frame. False,
 * *out untouched, when the section does not read or memory cannot be had for
 * the map. */
static bool read_heap_source_map(const uint8_t *data, size_t len, size_t *offset,
                                 Beast2StringTableDec *st, EastSourceMap **out)
{
    EastSourceMap parsed;
    if (!read_source_map_section(data, len, offset, st, &parsed)) return false;
    EastSourceMap *sm = east_source_map_new();
    if (!sm) {
        beast2_source_map_free(&parsed);
        east_builtin_error("beast2 v4: out of memory reading the source map");
        return false;
    }
    sm->stacks = parsed.stacks;
    sm->stack_counts = parsed.stack_counts;
    sm->num_stacks = parsed.num_stacks;
    *out = sm;
    return true;
}

/* The sections after the type table, read and held for one decode. */
typedef struct {
    TypeTableResult tt;
    Beast2StringTableDec st;
    EastSourceMap *sm;
    Beast2MutableValues mv;
} B2V4Sections;

/* Reads the string table, source map and value table sections at *offset,
 * the type table already in s->tt. False when one does not read: the decode
 * fails there, whatever a value stream after it would make of the bytes — a
 * Null root reads none, and would read as null after any section. What was
 * read is in `s`, for b2v4_sections_free. */
static bool b2v4_read_sections(const uint8_t *data, size_t len, size_t *offset, B2V4Sections *s,
                               bool frozen)
{
    s->st = read_string_table_section(data, len, offset);
    return !s->st.failed && read_heap_source_map(data, len, offset, &s->st, &s->sm) &&
           read_value_table_section(data, len, offset, s->tt.types, s->tt.count, &s->st, frozen,
                                    &s->mv);
}

/* Decodes the value stream at *offset as `type`, against the sections. */
static EastValue *b2v4_decode_stream(const uint8_t *data, size_t len, size_t *offset,
                                     EastType *type, B2V4Sections *s, bool frozen)
{
    Beast2DecodeCtx dctx;
    beast2_dec_ctx_init(&dctx);
    dctx.global_types = s->tt.types;
    dctx.global_type_table_size = s->tt.count;
    dctx.string_table = &s->st;
    dctx.rows = s->mv.count ? &s->mv : NULL;
    dctx.source_map = s->sm;
    dctx.frozen = frozen;
    EastValue *result = beast2_decode_value(data, len, offset, type, &dctx);
    beast2_dec_ctx_free(&dctx);
    return result;
}

/* Lets go of the sections: the value table's reference to each row among
 * them — the decoded value holds its own to each row it names. */
static void b2v4_sections_free(B2V4Sections *s)
{
    type_table_result_free(&s->tt);
    string_table_dec_free(&s->st);
    east_source_map_release(s->sm);
    beast2_mutable_values_free(&s->mv);
}

EastValue *east_beast2_v4_decode_full(const uint8_t *data, size_t len, EastType *type, bool frozen)
{
    if (!data || !type) return NULL;
    if (len < 8) return NULL;

    /* 1. Verify magic bytes */
    if (memcmp(data, BEAST2_MAGIC, 8) != 0) return NULL;

    /* Ensure type system is initialized */
    if (!east_type_type) east_type_of_type_init();

    size_t offset = 8;

    /* 2. Read flat type table section; its root must be the type asked for —
     * a table that names no root names no type, and is refused. */
    B2V4Sections s = {0};
    s.tt = read_type_table_section(data, len, &offset);
    if (!s.tt.root_type || !b2_decode_type_matches(s.tt.root_type, type)) {
        type_table_result_free(&s.tt);
        return NULL;
    }

    /* 3-5. String table, source map, value table (two-pass) */
    if (!b2v4_read_sections(data, len, &offset, &s, frozen)) {
        b2v4_sections_free(&s);
        return NULL;
    }

    /* 6. Decode value stream */
    EastValue *result = b2v4_decode_stream(data, len, &offset, type, &s, frozen);

    /* 7. Verify all bytes consumed */
    if (result && offset != len) {
        east_value_release(result);
        result = NULL;
    }
    b2v4_sections_free(&s);
    return result;
}

EastValue *east_beast2_v4_decode_auto(const uint8_t *data, size_t len)
{
    if (!data || len < 8) return NULL;
    if (memcmp(data, BEAST2_MAGIC, 8) != 0) return NULL;

    if (!east_type_type) east_type_of_type_init();

    size_t offset = 8;

    /* 1. Read flat type table (includes root type) */
    B2V4Sections s = {0};
    s.tt = read_type_table_section(data, len, &offset);
    if (!s.tt.root_type) {
        type_table_result_free(&s.tt);
        return NULL;
    }

    /* 2-4. String table, source map, value table */
    if (!b2v4_read_sections(data, len, &offset, &s, false)) {
        b2v4_sections_free(&s);
        return NULL;
    }

    /* 5. Decode value stream using root type */
    EastValue *result = b2v4_decode_stream(data, len, &offset, s.tt.root_type, &s, false);
    if (result && offset != len) {
        east_value_release(result);
        result = NULL;
    }
    b2v4_sections_free(&s);
    return result;
}

IRNode *east_beast2_v4_decode_ir(const uint8_t *data, size_t len, EastValue **ir_value_out,
                                 EastSourceMap **source_map_out)
{
    if (ir_value_out) *ir_value_out = NULL;
    if (source_map_out) *source_map_out = NULL;
    if (!data || len < 8) return NULL;
    if (memcmp(data, BEAST2_MAGIC, 8) != 0) return NULL;
    if (!east_type_type) east_type_of_type_init();

    size_t offset = 8;
    B2V4Sections s = {0};
    s.tt = read_type_table_section(data, len, &offset);
    if (!s.tt.root_type || !b2_decode_type_matches(s.tt.root_type, east_ir_type)) {
        type_table_result_free(&s.tt);
        return NULL;
    }
    /* Read the rest (IR arrays are mutable containers in the value table) */
    if (!b2v4_read_sections(data, len, &offset, &s, false)) {
        b2v4_sections_free(&s);
        return NULL;
    }

    /* Decode IR as EastValue variant tree */
    EastValue *ir_value = b2v4_decode_stream(data, len, &offset, east_ir_type, &s, false);
    if (!ir_value) {
        b2v4_sections_free(&s);
        return NULL;
    }

    IRNode *ir = east_ir_from_value(ir_value);

    if (ir_value_out) {
        *ir_value_out = ir_value;
    } else {
        east_value_release(ir_value);
    }

    /* Hand the caller the map's reference when asked for and the blob carried
     * any stacks; otherwise the sections' release drops it. */
    if (source_map_out && s.sm && s.sm->num_stacks > 0) {
        *source_map_out = s.sm;
        s.sm = NULL;
    }
    b2v4_sections_free(&s);
    return ir;
}

EastType *east_beast2_v4_extract_type(const uint8_t *data, size_t len)
{
    if (!data || len < 8) return NULL;
    if (memcmp(data, BEAST2_MAGIC, 8) != 0) return NULL;

    if (!east_type_type) east_type_of_type_init();

    size_t offset = 8;
    TypeTableResult tt = read_type_table_section(data, len, &offset);
    EastType *root = tt.root_type;
    if (root) east_type_retain(root);
    type_table_result_free(&tt);
    return root;
}
