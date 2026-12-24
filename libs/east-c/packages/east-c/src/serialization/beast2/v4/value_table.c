/*
 * BEAST2 v4 Mutable Value Table.
 *
 * All mutable containers (Array, Set, Dict, Ref) reachable from the root
 * value are collected into this table. Encoding emits varint(table_index)
 * wherever a mutable type appears.
 *
 * Section format:
 *   varint(section_byte_length)
 *   varint(entry_count)
 *   repeated entry_count times:
 *     varint(entry_byte_length)
 *     uint8(kind_tag)          0x0A=Array, 0x0B=Dict, 0x0C=Set, 0x0D=Ref
 *     varint(elem_type_idx)    (Dict: key_type_idx, val_type_idx)
 *     varint(element_count)    (Ref: omitted, always 1)
 *     [element data...]
 */

#include "../internal.h"
#include "../../value_kind.h"

/* ================================================================== */
/*  Value table init / free                                            */
/* ================================================================== */

void beast2_vt_init(Beast2ValueTable *vt)
{
    vt->count = 0;
    vt->capacity = 32;
    vt->entries = calloc(32, sizeof(Beast2VTEntry));
    vt->map_mask = 63;
    vt->map_count = 0;
    vt->map = calloc(64, sizeof(Beast2PtrSlot));
    vt->stack = (EastStackRoom){0};
    vt->failed = !vt->entries || !vt->map;
}

void beast2_vt_free(Beast2ValueTable *vt)
{
    free(vt->entries);
    free(vt->map);
    vt->entries = NULL;
    vt->map = NULL;
}

/* ================================================================== */
/*  Identity map: EastValue* → table index                             */
/* ================================================================== */

/* The map grows before it is 70% full; one that cannot grow fails the
 * table, and nothing more is added, so a probe always meets an empty slot. */
static bool vt_map_grow(Beast2ValueTable *vt)
{
    int old_cap = vt->map_mask + 1;
    int new_cap = old_cap * 2;
    int new_mask = new_cap - 1;
    Beast2PtrSlot *new_map = calloc((size_t)new_cap, sizeof(Beast2PtrSlot));
    if (!new_map) {
        vt->failed = true;
        return false;
    }
    for (int i = 0; i < old_cap; i++) {
        if (vt->map[i].key != 0) {
            uint32_t h = b2_hash_ptr(vt->map[i].key) & (uint32_t)new_mask;
            while (new_map[h].key != 0)
                h = (h + 1) & (uint32_t)new_mask;
            new_map[h] = vt->map[i];
        }
    }
    free(vt->map);
    vt->map = new_map;
    vt->map_mask = new_mask;
    return true;
}

int beast2_vt_find(Beast2ValueTable *vt, EastValue *value)
{
    if (!vt->map) return -1;
    uintptr_t key = (uintptr_t)value;
    uint32_t h = b2_hash_ptr(key) & (uint32_t)vt->map_mask;
    for (;;) {
        if (vt->map[h].key == key) return (int)vt->map[h].idx;
        if (vt->map[h].key == 0) return -1;
        h = (h + 1) & (uint32_t)vt->map_mask;
    }
}

static bool vt_map_add(Beast2ValueTable *vt, EastValue *value, size_t idx)
{
    if (vt->map_count * 10 >= (vt->map_mask + 1) * 7 && !vt_map_grow(vt)) return false;
    uintptr_t key = (uintptr_t)value;
    uint32_t h = b2_hash_ptr(key) & (uint32_t)vt->map_mask;
    while (vt->map[h].key != 0)
        h = (h + 1) & (uint32_t)vt->map_mask;
    vt->map[h].key = key;
    vt->map[h].idx = idx;
    vt->map_count++;
    return true;
}

/* Adds an entry; false (the table failed) when memory cannot be had. */
static bool vt_add_entry(Beast2ValueTable *vt, uint8_t kind, EastType *type, EastValue *value)
{
    if (vt->failed) return false;
    if (vt->count >= vt->capacity) {
        void *grown = vt->entries;
        size_t cap = vt->capacity;
        if (!east_grow(&grown, &cap, vt->count + 1, sizeof(Beast2VTEntry))) {
            vt->failed = true;
            return false;
        }
        vt->entries = grown;
        vt->capacity = cap;
    }
    if (!vt_map_add(vt, value, vt->count)) return false;
    size_t idx = vt->count++;
    vt->entries[idx].kind = kind;
    vt->entries[idx].type = type;
    vt->entries[idx].value = value;
    return true;
}

/* ================================================================== */
/*  Walk: collect all mutable containers depth-first                   */
/* ================================================================== */

/* Containers are read back by row, so one in another nests a value no deeper
 * for the decoder: the walk is held to its stack alone, and what nests in a
 * row to the encoder's bound (value_encode.c). */
static void vt_walk(Beast2ValueTable *vt, EastValue *value, EastType *type, Beast2FlatTypeTable *tt)
{
    if (!value || !type || vt->failed) return;
    if (type->kind < EAST_TYPE_ARRAY) return; /* a scalar holds no container */
    if (!east_stack_room_left(&vt->stack)) {
        east_builtin_error(BEAST2_TOO_DEEP_TO_ENCODE_MSG);
        vt->failed = true;
        return;
    }

    switch (type->kind) {
    case EAST_TYPE_ARRAY: {
        if (beast2_vt_find(vt, value) >= 0) return;
        if (!vt_add_entry(vt, VT_TAG_ARRAY, type, value)) return;
        EastType *elem = type->data.element;
        for (size_t i = 0; i < value->data.array.len; i++)
            vt_walk(vt, value->data.array.items[i], elem, tt);
        return;
    }
    case EAST_TYPE_SET: {
        if (beast2_vt_find(vt, value) >= 0) return;
        if (!vt_add_entry(vt, VT_TAG_SET, type, value)) return;
        /* The elements are read by index: their cache made whole once. */
        if (!east_set_sync(value)) {
            vt->failed = true;
            return;
        }
        EastType *elem = type->data.element;
        for (size_t i = 0; i < value->data.set.len; i++)
            vt_walk(vt, east_set_at(value, i), elem, tt);
        return;
    }
    case EAST_TYPE_DICT: {
        if (beast2_vt_find(vt, value) >= 0) return;
        if (!vt_add_entry(vt, VT_TAG_DICT, type, value)) return;
        if (!east_dict_sync(value)) {
            vt->failed = true;
            return;
        }
        EastType *kt = type->data.dict.key;
        EastType *vt_type = type->data.dict.value;
        for (size_t i = 0; i < value->data.dict.len; i++) {
            vt_walk(vt, east_dict_key_at(value, i), kt, tt);
            vt_walk(vt, east_dict_val_at(value, i), vt_type, tt);
        }
        return;
    }
    case EAST_TYPE_REF: {
        if (beast2_vt_find(vt, value) >= 0) return;
        if (!vt_add_entry(vt, VT_TAG_REF, type, value)) return;
        vt_walk(vt, value->data.ref.value, type->data.element, tt);
        return;
    }
    case EAST_TYPE_STRUCT: {
        size_t nf = type->data.struct_.num_fields;
        for (size_t i = 0; i < nf; i++) {
            EastValue *fval = (value->kind == EAST_VAL_STRUCT && i < value->data.struct_.num_fields)
                                  ? value->data.struct_.field_values[i]
                                  : NULL;
            if (fval) vt_walk(vt, fval, type->data.struct_.fields[i].type, tt);
        }
        return;
    }
    case EAST_TYPE_VARIANT: {
        /* The case is the one the encoder writes: found by its tag in the
         * type being written (a variant made under a narrower type holds
         * its index in that one), the stored index only for a value with
         * no tag (value_encode.c). */
        const char *tag = value->data.variant.case_tag;
        size_t ci = tag ? east_variant_type_case_idx(type, tag) : SIZE_MAX;
        if (ci == SIZE_MAX) ci = value->data.variant.case_idx;
        if (ci < type->data.variant.num_cases)
            vt_walk(vt, value->data.variant.value, type->data.variant.cases[ci].type, tt);
        return;
    }
    case EAST_TYPE_RECURSIVE:
        if (type->data.recursive.node) {
            /* Register recursive wrapper in type table during walk */
            if (tt) flat_tt_add_et(tt, type);
            vt_walk(vt, value, type->data.recursive.node, tt);
        }
        return;
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION: {
        /* Walk IR body as EastTypeValue variant tree, then walk captures */
        EastCompiledFn *fn = value->data.function.compiled;
        if (!fn) return;

        if (fn->source_ir) {
            /* Walk IR value tree — IR-internal arrays are mutable containers */
            if (!east_ir_type) east_type_of_type_init();
            vt_walk(vt, fn->source_ir, east_ir_type, tt);
            /* Walk capture values: each the value its variable holds, under
             * the variable's own type, as the encoder writes it. */
            EastValue *fn_struct = fn->source_ir->data.variant.value;
            EastValue *caps_arr = east_struct_get_field_idx(fn_struct, 2); /* captures */
            size_t ncaps =
                (caps_arr && caps_arr->kind == EAST_VAL_ARRAY) ? caps_arr->data.array.len : 0;
            for (size_t i = 0; i < ncaps; i++) {
                EastValue *cap_var = caps_arr->data.array.items[i];
                EastValue *cap_s = cap_var->data.variant.value;
                EastValue *type_v = east_struct_get_field_idx(cap_s, 0); /* type */
                EastValue *name_v = east_struct_get_field_idx(cap_s, 2); /* name */
                EastType *cap_type = east_type_from_value(type_v);
                EastValue *cap_val = env_get(fn->captures, name_v->data.string.data);
                if (cap_val) vt_walk(vt, cap_val, cap_type, tt);
                if (cap_type) east_type_release(cap_type);
            }
        }
        return;
    }
    default:
        return; /* primitives, Vector, Matrix — not mutable containers */
    }
}

void beast2_vt_walk(Beast2ValueTable *vt, EastValue *value, EastType *type, Beast2FlatTypeTable *tt)
{
    vt_walk(vt, value, type, tt);
}

/* ================================================================== */
/*  Write value table section                                          */
/* ================================================================== */

/* Encode a single element (inline for non-mutable, varint index for mutable) */
static void vt_encode_elem(ByteBuffer *buf, EastValue *value, EastType *type, Beast2EncodeCtx *ctx)
{
    if (!type || !value) return;

    /* Mutable container → emit varint(table_index) */
    if (type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
        type->kind == EAST_TYPE_DICT || type->kind == EAST_TYPE_REF) {
        int idx = beast2_vt_find(ctx->value_table, value);
        write_varint(buf, (uint64_t)(idx >= 0 ? idx : 0));
        return;
    }

    /* Non-mutable → inline encode */
    beast2_encode_value(buf, value, type, ctx);
}

void write_value_table_section(Beast2ValueTable *vt, Beast2EncodeCtx *ctx, ByteBuffer *buf)
{
    if (vt->failed) return;
    ByteBuffer *section = byte_buffer_new(256);
    ByteBuffer *entry = byte_buffer_new(64);
    if (!section || !entry) {
        byte_buffer_free(section);
        byte_buffer_free(entry);
        vt->failed = true;
        return;
    }
    write_varint(section, vt->count);

    for (size_t i = 0; i < vt->count; i++) {
        Beast2VTEntry *e = &vt->entries[i];
        entry->len = 0;

        /* kind tag */
        byte_buffer_write_u8(entry, e->kind);

        EastType *type = e->type;
        EastValue *value = e->value;

        switch (e->kind) {
        case VT_TAG_ARRAY: {
            EastType *elem = type->data.element;
            size_t elem_idx = flat_tt_add_et(ctx->flat_type_table, elem);
            write_varint(entry, elem_idx);
            size_t count = value->data.array.len;
            write_varint(entry, count);
            for (size_t j = 0; j < count; j++)
                vt_encode_elem(entry, value->data.array.items[j], elem, ctx);
            break;
        }
        case VT_TAG_SET: {
            EastType *elem = type->data.element;
            size_t elem_idx = flat_tt_add_et(ctx->flat_type_table, elem);
            write_varint(entry, elem_idx);
            size_t count = value->data.set.len;
            write_varint(entry, count);
            if (!east_set_sync(value)) {
                vt->failed = true;
                break;
            }
            for (size_t j = 0; j < count; j++)
                vt_encode_elem(entry, east_set_at(value, j), elem, ctx);
            break;
        }
        case VT_TAG_DICT: {
            EastType *kt = type->data.dict.key;
            EastType *vt_t = type->data.dict.value;
            size_t ki = flat_tt_add_et(ctx->flat_type_table, kt);
            size_t vi = flat_tt_add_et(ctx->flat_type_table, vt_t);
            write_varint(entry, ki);
            write_varint(entry, vi);
            size_t count = value->data.dict.len;
            write_varint(entry, count);
            if (!east_dict_sync(value)) {
                vt->failed = true;
                break;
            }
            for (size_t j = 0; j < count; j++) {
                vt_encode_elem(entry, east_dict_key_at(value, j), kt, ctx);
                vt_encode_elem(entry, east_dict_val_at(value, j), vt_t, ctx);
            }
            break;
        }
        case VT_TAG_REF: {
            EastType *inner = type->data.element;
            size_t inner_idx = flat_tt_add_et(ctx->flat_type_table, inner);
            write_varint(entry, inner_idx);
            vt_encode_elem(entry, value->data.ref.value, inner, ctx);
            break;
        }
        }
        if (vt->failed) break;

        /* Write entry_byte_length + entry data */
        write_varint(section, entry->len);
        byte_buffer_write_bytes(section, entry->data, entry->len);
    }
    /* An entry or the section that could not grow is short: the table fails.
     * The entry buffer is reused, and keeps its failed state across entries. */
    if (byte_buffer_failed(entry) || byte_buffer_failed(section)) vt->failed = true;
    byte_buffer_free(entry);

    /* Write section_byte_length + section data */
    if (!vt->failed) {
        write_varint(buf, section->len);
        byte_buffer_write_bytes(buf, section->data, section->len);
    }
    byte_buffer_free(section);
}

/* ================================================================== */
/*  Naming a row                                                       */
/* ================================================================== */

EastValue *beast2_take_row(Beast2DecodeCtx *ctx, uint64_t idx, EastType *type)
{
    Beast2MutableValues *mv = ctx->rows;
    if (!mv || idx >= mv->count || !mv->values[idx]) {
        /* An out-of-range table ref is corruption, not a null (#287). */
        east_builtin_error("beast2 v4: a container names a row the value table does not hold");
        return NULL;
    }
    uint8_t kind;
    EastType *first;
    EastType *second = NULL;
    switch (type ? type->kind : EAST_TYPE_NEVER) {
    case EAST_TYPE_ARRAY:
        kind = VT_TAG_ARRAY;
        first = type->data.element;
        break;
    case EAST_TYPE_SET:
        kind = VT_TAG_SET;
        first = type->data.element;
        break;
    case EAST_TYPE_DICT:
        kind = VT_TAG_DICT;
        first = type->data.dict.key;
        second = type->data.dict.value;
        break;
    case EAST_TYPE_REF:
        kind = VT_TAG_REF;
        first = type->data.element;
        break;
    default:
        east_builtin_error("beast2 v4: a row is named where no container is");
        return NULL;
    }
    /* A row is named only as the type it is — the kind and element types
     * its own header gives it — so no container is read as another type. */
    if (mv->kinds[idx] != kind || !b2_same_type(mv->first[idx], first) ||
        (kind == VT_TAG_DICT && !b2_same_type(mv->second[idx], second))) {
        char msg[128];
        snprintf(msg, sizeof msg,
                 "beast2 v4: the value table's row %llu is not of the type it is named as",
                 (unsigned long long)idx);
        east_builtin_error(msg);
        return NULL;
    }
    /* A Set's element or a Dict's key orders its container, so a row it
     * names must be full when it is inserted — the second pass fills the
     * rows after the one it is filling first — and named nowhere else,
     * where a change would reorder it under the set. */
    if (ctx->key_depth > 0 ? mv->named[idx] != 0 || idx <= ctx->filling : mv->named[idx] == 2) {
        char msg[160];
        snprintf(msg, sizeof msg,
                 "beast2 v4: the value table's row %llu is a Set's element or a Dict's key "
                 "named elsewhere too, or before it is read",
                 (unsigned long long)idx);
        east_builtin_error(msg);
        return NULL;
    }
    mv->named[idx] = ctx->key_depth > 0 ? 2 : 1;
    east_value_retain(mv->values[idx]);
    return mv->values[idx];
}

/* ================================================================== */
/*  Read value table section (two-pass)                                */
/* ================================================================== */

/* Posts the refusal of row `row`, whose entry holds bytes its elements do not
 * take. */
static void vt_row_too_long(size_t row)
{
    char msg[96];
    snprintf(msg, sizeof msg, "beast2 v4: the value table's row %zu has bytes after its elements",
             row);
    east_builtin_error(msg);
}

/* Whether row `row`, holding `count` elements, fits the `bytes_left` of its
 * entry after its header: each element costs at least one byte — a Dict's
 * pair, unless its key and value both cost none — while elements that cost
 * none (`zero`) are bounded by BEAST2_MAX_ZERO_WIDTH_ELEMS, as in v5, and
 * take none of the entry, which must then end with the header. A row whose
 * entry cannot be its elements is so refused before one of them is built,
 * however many it claims. */
static bool vt_row_fits(uint64_t count, bool zero, size_t bytes_left, size_t row)
{
    if (!zero) return count <= (uint64_t)bytes_left;
    if (bytes_left != 0) {
        vt_row_too_long(row);
        return false;
    }
    return count <= BEAST2_MAX_ZERO_WIDTH_ELEMS;
}

/* An element of a row: a container it names by index, or a value read in
 * place. NULL, with the decode failed, when it does not read. */
static EastValue *vt_read_element(const uint8_t *data, size_t entry_end, size_t *off,
                                  EastType *type, Beast2DecodeCtx *dctx)
{
    if (type && (type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
                 type->kind == EAST_TYPE_DICT || type->kind == EAST_TYPE_REF)) {
        uint64_t idx;
        if (!read_varint_checked(data, entry_end, off, &idx)) return NULL;
        return beast2_take_row(dctx, idx, type);
    }
    return beast2_decode_value(data, entry_end, off, type, dctx);
}

/* Posts the refusal of a row whose elements its container could not take for
 * want of memory. */
static void vt_fill_failed(void)
{
    east_builtin_error("beast2 v4: out of memory filling a container");
}

/* A Set's element or a Dict's key: an element read as a key. */
static EastValue *vt_read_key(const uint8_t *data, size_t entry_end, size_t *off, EastType *type,
                              Beast2DecodeCtx *dctx)
{
    dctx->key_depth++;
    EastValue *key = vt_read_element(data, entry_end, off, type, dctx);
    dctx->key_depth--;
    return key;
}

/* Posts TypeScript's refusal of a value table section its rows do not fill:
 * the rows end at `got`, the section at `expected`. */
static void vt_section_size_mismatch(size_t expected, size_t got)
{
    char msg[96];
    snprintf(msg, sizeof msg, "Value table section size mismatch: expected %zu, got %zu", expected,
             got);
    east_builtin_error(msg);
}

bool read_value_table_section(const uint8_t *data, size_t len, size_t *offset, EastType **types,
                              size_t type_count, Beast2StringTableDec *st, bool frozen,
                              Beast2MutableValues *out)
{
    /* Input bytes are untrusted: all reads are bounds-checked, entry extents
     * are validated against the section, which the entries fill exactly,
     * declared element counts are bounded by the entry's own byte length
     * before a single element is read (each element costs >= 1 byte; a row
     * of elements that cost none ends with its header), and every table index
     * is range-checked. On malformed input, *out is an empty table, *offset
     * is clamped to len, and false is returned. */
    Beast2MutableValues mv = {0};
    size_t *entry_offsets = NULL;
    size_t *entry_lengths = NULL;
    bool pass2 = false;
    Beast2DecodeCtx dctx;

    uint64_t section_byte_length;
    if (!read_varint_checked(data, len, offset, &section_byte_length)) goto fail;
    if (section_byte_length > len - *offset) goto fail;
    size_t section_end = *offset + (size_t)section_byte_length;
    uint64_t entry_count;
    if (!read_varint_checked(data, section_end, offset, &entry_count)) goto fail;

    if (entry_count == 0) {
        if (*offset != section_end) {
            /* TypeScript's words, which give no offsets here. */
            east_builtin_error("Value table section size mismatch");
            goto fail;
        }
        *out = mv;
        return true;
    }

    /* Each entry needs >= 2 bytes (length varint + kind tag) */
    if (entry_count > (section_end - *offset) / 2) goto fail;

    size_t rows = (size_t)entry_count;
    mv.values = calloc(rows, sizeof(EastValue *));
    mv.kinds = calloc(rows, 1);
    mv.first = calloc(rows, sizeof(EastType *));
    mv.second = calloc(rows, sizeof(EastType *));
    mv.named = calloc(rows, 1);

    /* Track entry offsets and byte lengths for two-pass decode */
    entry_offsets = calloc(rows, sizeof(size_t));
    entry_lengths = calloc(rows, sizeof(size_t));
    if (!mv.values || !mv.kinds || !mv.first || !mv.second || !mv.named || !entry_offsets ||
        !entry_lengths)
        goto fail;
    /* Only once every array is there: the release walks `count` rows. */
    mv.count = rows;

    /* Pass 1: pre-allocate empty containers, skip element data */
    for (size_t i = 0; i < mv.count; i++) {
        uint64_t entry_byte_length;
        if (!read_varint_checked(data, section_end, offset, &entry_byte_length)) goto fail;
        size_t entry_start = *offset;
        if (entry_byte_length == 0 || entry_byte_length > section_end - entry_start) goto fail;
        size_t entry_end = entry_start + (size_t)entry_byte_length;
        uint8_t kind_tag = data[(*offset)++];
        mv.kinds[i] = kind_tag;

        switch (kind_tag) {
        case VT_TAG_ARRAY:
        case VT_TAG_SET: {
            uint64_t eidx, count;
            if (!read_varint_checked(data, entry_end, offset, &eidx)) goto fail;
            if (!read_varint_checked(data, entry_end, offset, &count)) goto fail;
            EastType *etype = (eidx < type_count) ? types[eidx] : NULL;
            mv.first[i] = etype;
            /* Each element costs >= 1 byte in the entry payload — unless the
             * element type encodes to nothing at all (Array<Null>), where the
             * byte bound says nothing and a fixed cap is the only guard. Such
             * a row is given room only as its elements are read, so the
             * bytes pay for what is set aside. */
            bool zero = b2_type_is_zero_width(etype);
            if (!vt_row_fits(count, zero, entry_end - *offset, i)) goto fail;
            size_t room = zero ? 0 : (size_t)count;
            mv.values[i] = kind_tag == VT_TAG_ARRAY ? east_array_new_with_capacity(etype, room)
                                                    : east_set_new_with_capacity(etype, room);
            break;
        }
        case VT_TAG_DICT: {
            uint64_t kidx, vidx, count;
            if (!read_varint_checked(data, entry_end, offset, &kidx)) goto fail;
            if (!read_varint_checked(data, entry_end, offset, &vidx)) goto fail;
            if (!read_varint_checked(data, entry_end, offset, &count)) goto fail;
            EastType *ktype = (kidx < type_count) ? types[kidx] : NULL;
            EastType *vtype = (vidx < type_count) ? types[vidx] : NULL;
            mv.first[i] = ktype;
            mv.second[i] = vtype;
            /* A Dict pair costs >= 1 byte unless its key and value both cost
             * none. */
            bool zero = b2_type_is_zero_width(ktype) && b2_type_is_zero_width(vtype);
            if (!vt_row_fits(count, zero, entry_end - *offset, i)) goto fail;
            mv.values[i] = east_dict_new_with_capacity(ktype, vtype, zero ? 0 : (size_t)count);
            break;
        }
        case VT_TAG_REF: {
            uint64_t inner_idx;
            if (!read_varint_checked(data, entry_end, offset, &inner_idx)) goto fail;
            mv.first[i] = (inner_idx < type_count) ? types[inner_idx] : NULL;
            mv.values[i] = east_ref_new(east_null());
            break;
        }
        default:
            goto fail; /* unknown kind tag */
        }

        if (!mv.values[i]) goto fail; /* container allocation failed */

        /* The frozen brand goes on at construction — pass 2 fills through the
         * raw value helpers, which the brand does not guard. */
        if (frozen) east_value_set_frozen(mv.values[i]);

        entry_offsets[i] = entry_start;
        entry_lengths[i] = (size_t)entry_byte_length;
        *offset = entry_end;
    }

    /* The rows fill the section exactly, checked before any is filled. */
    if (*offset != section_end) {
        vt_section_size_mismatch(section_end, *offset);
        goto fail;
    }

    /* Pass 2: fill elements in REVERSE order (children before parents) */
    beast2_dec_ctx_init(&dctx);
    pass2 = true;
    dctx.string_table = st;
    dctx.global_types = types;
    dctx.global_type_table_size = type_count;
    dctx.rows = &mv;
    dctx.frozen = frozen;

    for (size_t i = mv.count; i-- > 0;) {
        size_t off = entry_offsets[i];
        size_t entry_end = entry_offsets[i] + entry_lengths[i];
        uint8_t kind_tag = data[off++];
        dctx.filling = i;

        switch (kind_tag) {
        case VT_TAG_ARRAY: {
            uint64_t elem_type_idx, count;
            if (!read_varint_checked(data, entry_end, &off, &elem_type_idx)) goto fail;
            if (!read_varint_checked(data, entry_end, &off, &count)) goto fail;
            EastType *elem_type = mv.first[i];
            EastValue *arr = mv.values[i];
            size_t before = arr->data.array.len;
            for (uint64_t j = 0; j < count; j++) {
                EastValue *elem = vt_read_element(data, entry_end, &off, elem_type, &dctx);
                /* A failed element decode MUST fail the whole decode — skipping
                 * it silently truncates the array AND leaves `off` desynced,
                 * corrupting everything after it (#287). */
                if (!elem) goto fail;
                east_array_push(arr, elem);
                east_value_release(elem);
            }
            /* A push that cannot grow the array leaves it as it was: once the
             * row is in, the array holds every element of it or the decode
             * fails — checked once per row. */
            if ((uint64_t)(arr->data.array.len - before) != count) {
                vt_fill_failed();
                goto fail;
            }
            break;
        }
        case VT_TAG_SET: {
            uint64_t elem_type_idx, count;
            if (!read_varint_checked(data, entry_end, &off, &elem_type_idx)) goto fail;
            if (!read_varint_checked(data, entry_end, &off, &count)) goto fail;
            EastType *elem_type = mv.first[i];
            EastValue *set = mv.values[i];
            /* Elements that encode to nothing are all the one value their
             * type has: a Set of them holds it once, however many times its
             * count names it — as TypeScript's reader, adding each, ends up
             * with — so it is read once, the rest inserting nothing. */
            uint64_t reads = count > 1 && b2_type_is_zero_width(elem_type) ? 1 : count;
            for (uint64_t j = 0; j < reads; j++) {
                EastValue *elem = vt_read_key(data, entry_end, &off, elem_type, &dctx);
                if (!elem) goto fail; /* silent skip = truncation + desync (#287) */
                bool kept = east_codec_set_insert(set, elem);
                east_value_release(elem);
                if (!kept) {
                    vt_fill_failed();
                    goto fail;
                }
            }
            break;
        }
        case VT_TAG_DICT: {
            uint64_t key_type_idx, val_type_idx, count;
            if (!read_varint_checked(data, entry_end, &off, &key_type_idx)) goto fail;
            if (!read_varint_checked(data, entry_end, &off, &val_type_idx)) goto fail;
            if (!read_varint_checked(data, entry_end, &off, &count)) goto fail;
            EastType *key_type = mv.first[i];
            EastType *val_type = mv.second[i];
            EastValue *dict = mv.values[i];
            /* Keys and values that encode to nothing are each the one value
             * their type has: one pair, however many the count names, read
             * once, as for a Set's elements. */
            uint64_t reads =
                count > 1 && b2_type_is_zero_width(key_type) && b2_type_is_zero_width(val_type)
                    ? 1
                    : count;
            for (uint64_t j = 0; j < reads; j++) {
                EastValue *k = vt_read_key(data, entry_end, &off, key_type, &dctx);
                if (!k) goto fail; /* silent skip = truncation + desync (#287) */
                EastValue *v = vt_read_element(data, entry_end, &off, val_type, &dctx);
                if (!v) {
                    east_value_release(k);
                    goto fail;
                }
                bool kept = east_codec_dict_set(dict, k, v);
                east_value_release(k);
                east_value_release(v);
                if (!kept) {
                    vt_fill_failed();
                    goto fail;
                }
            }
            break;
        }
        case VT_TAG_REF: {
            uint64_t inner_type_idx;
            if (!read_varint_checked(data, entry_end, &off, &inner_type_idx)) goto fail;
            EastValue *inner = vt_read_element(data, entry_end, &off, mv.first[i], &dctx);
            if (!inner) goto fail; /* silent skip = truncation + desync (#287) */
            east_ref_set(mv.values[i], inner);
            east_value_release(inner);
            break;
        }
        }

        /* A well-formed entry is consumed EXACTLY — leftover bytes (no read
         * passes the entry's end) mean the element stream desynced from the
         * declared layout, which is corruption even when every element
         * "decoded" (#287). A row of elements that take no bytes was held to
         * that before it was read. */
        if (off != entry_end) {
            vt_row_too_long(i);
            goto fail;
        }
    }

    beast2_dec_ctx_free(&dctx);
    free(entry_offsets);
    free(entry_lengths);

    *offset = section_end;
    *out = mv;
    return true;

fail:
    /* A pass-2 failure has a decode context to free as well */
    if (pass2) beast2_dec_ctx_free(&dctx);
    beast2_mutable_values_free(&mv);
    free(entry_offsets);
    free(entry_lengths);
    *offset = len;
    *out = (Beast2MutableValues){0};
    return false;
}

void beast2_mutable_values_free(Beast2MutableValues *mv)
{
    if (!mv) return;
    for (size_t i = 0; i < mv->count; i++) {
        if (mv->values[i]) east_value_release(mv->values[i]);
    }
    free(mv->values);
    free(mv->kinds);
    free(mv->first);
    free(mv->second);
    free(mv->named);
    memset(mv, 0, sizeof(*mv));
}
