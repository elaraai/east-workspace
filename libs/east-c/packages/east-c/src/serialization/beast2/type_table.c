/*
 * BEAST2 Flat Type Table.
 *
 * Encode side: a post-order DFS over EastType* producing a flat array of
 * entries, one per distinct type. The table is CANONICAL — the same rules as
 * the TypeScript builder (libs/east/src/serialization/beast2/v4/type-table.ts)
 * so the same type writes the same bytes on every runtime (#770): children
 * are committed before their parents in declaration order, a Recursive
 * wrapper takes its index before its body is walked, an entry whose bytes
 * (tag + params) already exist is never written twice, and two Recursive
 * wrappers are one entry when east_type_equal says so. Pointer identity is
 * only a memo over the walk: a type reached again through a recursive
 * wrapper's body before its own commit, or as a second pointer of equal
 * structure, lands on the entry already written.
 *
 * Decode side: parse entries and reconstruct the EastType* array via the
 * east_*_type constructors.
 */

#include "internal.h"
#include "east/sha256.h"

/* ================================================================== */
/*  Beast2 Flat Type Table                                             */
/* ================================================================== */

void flat_tt_init(Beast2FlatTypeTable *t)
{
    memset(t, 0, sizeof(*t));
    t->capacity = 32;
    t->entries = calloc(32, sizeof(Beast2FlatEntry));
    t->et_map_mask = 63;
    t->et_map = calloc(64, sizeof(Beast2PtrSlot));
    t->etv_map_mask = 63;
    t->etv_map = calloc(64, sizeof(Beast2PtrSlot));
    t->content_map_mask = 63;
    t->content_map = calloc(64, sizeof(Beast2PtrSlot));
    t->failed = !t->entries || !t->et_map || !t->etv_map || !t->content_map;
}

void flat_tt_free(Beast2FlatTypeTable *t)
{
    for (size_t i = 0; t->entries && i < t->count; i++) {
        free(t->entries[i].params);
    }
    free(t->entries);
    free(t->et_map);
    free(t->etv_map);
    free(t->content_map);
    free(t->wrappers);
    free(t->wrapper_idx);
}

/* A fresh entry's index in *idx; false (the table failed) when memory cannot
 * be had for it. */
static bool flat_tt_allocate(Beast2FlatTypeTable *t, size_t *idx)
{
    if (t->count >= t->capacity) {
        void *grown = t->entries;
        size_t cap = t->capacity;
        if (!east_grow(&grown, &cap, t->count + 1, sizeof(Beast2FlatEntry))) {
            t->failed = true;
            return false;
        }
        t->entries = grown;
        t->capacity = cap;
    }
    *idx = t->count++;
    t->entries[*idx] = (Beast2FlatEntry){0, NULL, 0};
    return true;
}

/* Helper: write a varint to a temp buffer, return the bytes (NULL when memory
 * cannot be had) */
static uint8_t *varint_bytes(uint64_t val, size_t *out_len)
{
    uint8_t tmp[10];
    size_t n = 0;
    do {
        tmp[n] = (uint8_t)(val & 0x7f);
        val >>= 7;
        if (val > 0) tmp[n] |= 0x80;
        n++;
    } while (val > 0);
    uint8_t *result = malloc(n);
    if (!result) return NULL;
    memcpy(result, tmp, n);
    *out_len = n;
    return result;
}

/* Helper: concatenate params into a single buffer (NULL when memory cannot be
 * had) */
static uint8_t *concat_params(ByteBuffer *b)
{
    uint8_t *result = malloc(b->len ? b->len : 1);
    if (!result) return NULL;
    memcpy(result, b->data, b->len);
    return result;
}

/* ---- EastType* pointer hash map ---- */

/* The maps below grow before they are 70% full; one that cannot grow fails
 * the table, and an insert then adds nothing, so a probe always meets an
 * empty slot. */

static bool flat_tt_et_grow(Beast2FlatTypeTable *t)
{
    int old_cap = t->et_map_mask + 1;
    int new_cap = old_cap * 2;
    int new_mask = new_cap - 1;
    Beast2PtrSlot *new_map = calloc((size_t)new_cap, sizeof(Beast2PtrSlot));
    if (!new_map) {
        t->failed = true;
        return false;
    }
    for (int i = 0; i < old_cap; i++) {
        if (t->et_map[i].key != 0) {
            uint32_t h = b2_hash_ptr(t->et_map[i].key) & (uint32_t)new_mask;
            while (new_map[h].key != 0)
                h = (h + 1) & (uint32_t)new_mask;
            new_map[h] = t->et_map[i];
        }
    }
    free(t->et_map);
    t->et_map = new_map;
    t->et_map_mask = new_mask;
    return true;
}

int flat_tt_et_find(Beast2FlatTypeTable *t, EastType *type)
{
    if (!t->et_map) return -1;
    uintptr_t key = (uintptr_t)type;
    uint32_t h = b2_hash_ptr(key) & (uint32_t)t->et_map_mask;
    for (;;) {
        if (t->et_map[h].key == key) return (int)t->et_map[h].idx;
        if (t->et_map[h].key == 0) return -1;
        h = (h + 1) & (uint32_t)t->et_map_mask;
    }
}

static void flat_tt_et_add(Beast2FlatTypeTable *t, EastType *type, size_t idx)
{
    if (t->failed) return;
    if (t->et_map_count * 10 >= (t->et_map_mask + 1) * 7 && !flat_tt_et_grow(t)) return;
    uintptr_t key = (uintptr_t)type;
    uint32_t h = b2_hash_ptr(key) & (uint32_t)t->et_map_mask;
    while (t->et_map[h].key != 0)
        h = (h + 1) & (uint32_t)t->et_map_mask;
    t->et_map[h].key = key;
    t->et_map[h].idx = idx;
    t->et_map_count++;
}

/* ---- EastValue* pointer hash map ---- */

static bool flat_tt_etv_grow(Beast2FlatTypeTable *t)
{
    int old_cap = t->etv_map_mask + 1;
    int new_cap = old_cap * 2;
    int new_mask = new_cap - 1;
    Beast2PtrSlot *new_map = calloc((size_t)new_cap, sizeof(Beast2PtrSlot));
    if (!new_map) {
        t->failed = true;
        return false;
    }
    for (int i = 0; i < old_cap; i++) {
        if (t->etv_map[i].key != 0) {
            uint32_t h = b2_hash_ptr(t->etv_map[i].key) & (uint32_t)new_mask;
            while (new_map[h].key != 0)
                h = (h + 1) & (uint32_t)new_mask;
            new_map[h] = t->etv_map[i];
        }
    }
    free(t->etv_map);
    t->etv_map = new_map;
    t->etv_map_mask = new_mask;
    return true;
}

int flat_tt_etv_find(Beast2FlatTypeTable *t, EastValue *val)
{
    if (!t->etv_map) return -1;
    uintptr_t key = (uintptr_t)val;
    uint32_t h = b2_hash_ptr(key) & (uint32_t)t->etv_map_mask;
    for (;;) {
        if (t->etv_map[h].key == key) return (int)t->etv_map[h].idx;
        if (t->etv_map[h].key == 0) return -1;
        h = (h + 1) & (uint32_t)t->etv_map_mask;
    }
}

static void flat_tt_etv_add(Beast2FlatTypeTable *t, EastValue *val, size_t idx)
{
    if (t->failed) return;
    if (t->etv_map_count * 10 >= (t->etv_map_mask + 1) * 7 && !flat_tt_etv_grow(t)) return;
    uintptr_t key = (uintptr_t)val;
    uint32_t h = b2_hash_ptr(key) & (uint32_t)t->etv_map_mask;
    while (t->etv_map[h].key != 0)
        h = (h + 1) & (uint32_t)t->etv_map_mask;
    t->etv_map[h].key = key;
    t->etv_map[h].idx = idx;
    t->etv_map_count++;
}


/* ---- Entry-content hash map: (tag, params) → index ---- */

static uintptr_t flat_tt_content_key(uint8_t tag, const uint8_t *params, size_t len)
{
    /* The tag seeds the hash; a zero key marks an empty slot. */
    return (uintptr_t)(hash_byte_range(params, len, (uintptr_t)tag) | 1u);
}

static bool flat_tt_content_grow(Beast2FlatTypeTable *t)
{
    int old_cap = t->content_map_mask + 1;
    int new_cap = old_cap * 2;
    int new_mask = new_cap - 1;
    Beast2PtrSlot *new_map = calloc((size_t)new_cap, sizeof(Beast2PtrSlot));
    if (!new_map) {
        t->failed = true;
        return false;
    }
    for (int i = 0; i < old_cap; i++) {
        if (t->content_map[i].key != 0) {
            uint32_t h = (uint32_t)t->content_map[i].key & (uint32_t)new_mask;
            while (new_map[h].key != 0)
                h = (h + 1) & (uint32_t)new_mask;
            new_map[h] = t->content_map[i];
        }
    }
    free(t->content_map);
    t->content_map = new_map;
    t->content_map_mask = new_mask;
    return true;
}

/* The index of the entry with exactly these bytes, or -1. */
static int flat_tt_content_find(Beast2FlatTypeTable *t, uintptr_t key, uint8_t tag,
                                const uint8_t *params, size_t len)
{
    uint32_t h = (uint32_t)key & (uint32_t)t->content_map_mask;
    for (;;) {
        if (t->content_map[h].key == 0) return -1;
        if (t->content_map[h].key == key) {
            const Beast2FlatEntry *e = &t->entries[t->content_map[h].idx];
            if (e->tag == tag && e->params_len == len &&
                (len == 0 || memcmp(e->params, params, len) == 0))
                return (int)t->content_map[h].idx;
        }
        h = (h + 1) & (uint32_t)t->content_map_mask;
    }
}

static void flat_tt_content_add(Beast2FlatTypeTable *t, uintptr_t key, size_t idx)
{
    if (t->failed) return;
    if (t->content_map_count * 10 >= (t->content_map_mask + 1) * 7 && !flat_tt_content_grow(t))
        return;
    uint32_t h = (uint32_t)key & (uint32_t)t->content_map_mask;
    while (t->content_map[h].key != 0)
        h = (h + 1) & (uint32_t)t->content_map_mask;
    t->content_map[h].key = key;
    t->content_map[h].idx = idx;
    t->content_map_count++;
}

/* ---- Committed Recursive wrappers ---- */

static void flat_tt_wrapper_push(Beast2FlatTypeTable *t, EastType *wrapper, size_t idx)
{
    if (t->failed) return;
    if (t->wrapper_count >= t->wrapper_cap) {
        size_t new_cap = t->wrapper_cap ? t->wrapper_cap * 2 : 4;
        EastType **wrappers = realloc(t->wrappers, new_cap * sizeof(EastType *));
        if (wrappers) t->wrappers = wrappers;
        size_t *wrapper_idx = wrappers ? realloc(t->wrapper_idx, new_cap * sizeof(size_t)) : NULL;
        if (wrapper_idx) t->wrapper_idx = wrapper_idx;
        if (!wrappers || !wrapper_idx) {
            t->failed = true;
            return;
        }
        t->wrapper_cap = new_cap;
    }
    t->wrappers[t->wrapper_count] = wrapper;
    t->wrapper_idx[t->wrapper_count] = idx;
    t->wrapper_count++;
}

/* ---- DFS encoder: EastType* → flat table ---- */

/* Commit a type's entry after its children. Takes ownership of pb (frees it).
 * The same bytes are the same wire node: a type reached before — through a
 * recursive wrapper's body while this walk was still visiting its children,
 * or as a distinct pointer of equal structure — lands on the entry already
 * written, and the pointer maps only ever hold one slot per pointer. */
static size_t flat_tt_commit(Beast2FlatTypeTable *t, EastType *type, uint8_t tag, ByteBuffer *pb)
{
    /* Parameters that could not all be written are no entry: the table fails. */
    if (pb && byte_buffer_failed(pb)) {
        byte_buffer_free(pb);
        t->failed = true;
        return 0;
    }
    const uint8_t *params = pb ? pb->data : NULL;
    size_t params_len = pb ? pb->len : 0;
    uintptr_t key = flat_tt_content_key(tag, params, params_len);
    int existing = flat_tt_content_find(t, key, tag, params, params_len);
    if (existing >= 0) {
        if (flat_tt_et_find(t, type) < 0) flat_tt_et_add(t, type, (size_t)existing);
        if (pb) byte_buffer_free(pb);
        return (size_t)existing;
    }
    size_t idx;
    if (!flat_tt_allocate(t, &idx)) {
        if (pb) byte_buffer_free(pb);
        return 0;
    }
    if (flat_tt_et_find(t, type) < 0) flat_tt_et_add(t, type, idx);
    t->entries[idx].tag = tag;
    if (pb) {
        t->entries[idx].params = concat_params(pb);
        if (t->entries[idx].params) {
            t->entries[idx].params_len = pb->len;
        } else {
            t->failed = true;
        }
        byte_buffer_free(pb);
    }
    flat_tt_content_add(t, key, idx);
    return idx;
}

/* An entry's parameter buffer; NULL, the table failed, when memory cannot be
 * had for it. */
static ByteBuffer *flat_tt_params(Beast2FlatTypeTable *t, size_t cap)
{
    ByteBuffer *pb = byte_buffer_new(cap);
    if (!pb) t->failed = true;
    return pb;
}

/* The indices of `n` child types, added in order; NULL, the table failed,
 * when memory cannot be had or a child cannot be added. */
static size_t *flat_tt_add_children(Beast2FlatTypeTable *t, size_t n,
                                    EastType *(*child)(EastType *, size_t), EastType *type)
{
    size_t *indices = east_alloc_array(n, sizeof(size_t));
    if (!indices) {
        t->failed = true;
        return NULL;
    }
    for (size_t i = 0; i < n && !t->failed; i++)
        indices[i] = flat_tt_add_et(t, child(type, i));
    if (t->failed) {
        free(indices);
        return NULL;
    }
    return indices;
}

static EastType *field_child(EastType *type, size_t i)
{
    return type->data.struct_.fields[i].type;
}

static EastType *case_child(EastType *type, size_t i)
{
    return type->data.variant.cases[i].type;
}

static EastType *input_child(EastType *type, size_t i)
{
    return type->data.function.inputs[i];
}

/* A Struct's or Variant's entry: its member count, then each member's name
 * and index. */
static size_t flat_tt_add_members(Beast2FlatTypeTable *t, EastType *type,
                                  const EastTypeField *members, size_t n,
                                  EastType *(*child)(EastType *, size_t), uint8_t tag)
{
    size_t *indices = flat_tt_add_children(t, n, child, type);
    if (!indices) return 0;
    ByteBuffer *pb = flat_tt_params(t, 64);
    if (!pb) {
        free(indices);
        return 0;
    }
    write_varint(pb, n);
    for (size_t i = 0; i < n; i++) {
        const char *name = members[i].name;
        size_t name_len = strlen(name);
        write_varint(pb, name_len);
        byte_buffer_write_bytes(pb, (const uint8_t *)name, name_len);
        write_varint(pb, indices[i]);
    }
    free(indices);
    return flat_tt_commit(t, type, tag, pb);
}

size_t flat_tt_add_et(Beast2FlatTypeTable *t, EastType *type)
{
    if (t->failed) return 0;
    if (!type) {
        t->failed = true;
        return 0;
    }
    /* Check pointer dedup */
    int existing = flat_tt_et_find(t, type);
    if (existing >= 0) return (size_t)existing;

    /* Recursive: the entry exists only once the body does, so a repeat is
     * found by comparing types, not bytes — up to the naming of wrappers
     * (a wrapper's pointer, like its id, is not on the wire). Allocate
     * before recursing so self-references find this entry. */
    if (type->kind == EAST_TYPE_RECURSIVE) {
        for (size_t i = 0; i < t->wrapper_count; i++) {
            if (east_type_equal(t->wrappers[i], type)) {
                flat_tt_et_add(t, type, t->wrapper_idx[i]);
                return t->wrapper_idx[i];
            }
        }
        size_t idx;
        if (!flat_tt_allocate(t, &idx)) return 0;
        flat_tt_et_add(t, type, idx);
        size_t inner_idx = flat_tt_add_et(t, type->data.recursive.node);
        if (t->failed) return 0;
        size_t len;
        uint8_t *p = varint_bytes(inner_idx, &len);
        if (!p) {
            t->failed = true;
            return 0;
        }
        t->entries[idx].tag = BEAST2_TAG_RECURSIVE;
        t->entries[idx].params = p;
        t->entries[idx].params_len = len;
        flat_tt_wrapper_push(t, type, idx);
        return idx;
    }

    /* Primitives (no params) */
    if (type->kind <= EAST_TYPE_BLOB)
        return flat_tt_commit(t, type, BEAST2_TAG_FOR_KIND[type->kind], NULL);

    /* Single-element containers: Array, Set, Ref, Vector, Matrix */
    if (type->kind == EAST_TYPE_ARRAY || type->kind == EAST_TYPE_SET ||
        type->kind == EAST_TYPE_REF || type->kind == EAST_TYPE_VECTOR ||
        type->kind == EAST_TYPE_MATRIX) {
        size_t elem_idx = flat_tt_add_et(t, type->data.element);
        ByteBuffer *pb = t->failed ? NULL : flat_tt_params(t, 8);
        if (!pb) return 0;
        write_varint(pb, elem_idx);
        return flat_tt_commit(t, type, BEAST2_TAG_FOR_KIND[type->kind], pb);
    }

    /* Dict */
    if (type->kind == EAST_TYPE_DICT) {
        size_t key_idx = flat_tt_add_et(t, type->data.dict.key);
        size_t val_idx = flat_tt_add_et(t, type->data.dict.value);
        ByteBuffer *pb = t->failed ? NULL : flat_tt_params(t, 16);
        if (!pb) return 0;
        write_varint(pb, key_idx);
        write_varint(pb, val_idx);
        return flat_tt_commit(t, type, BEAST2_TAG_DICT, pb);
    }

    /* Struct */
    if (type->kind == EAST_TYPE_STRUCT)
        return flat_tt_add_members(t, type, type->data.struct_.fields,
                                   type->data.struct_.num_fields, field_child, BEAST2_TAG_STRUCT);

    /* Variant */
    if (type->kind == EAST_TYPE_VARIANT)
        return flat_tt_add_members(t, type, type->data.variant.cases, type->data.variant.num_cases,
                                   case_child, BEAST2_TAG_VARIANT);

    /* Function / AsyncFunction */
    if (type->kind == EAST_TYPE_FUNCTION || type->kind == EAST_TYPE_ASYNC_FUNCTION) {
        size_t ni = type->data.function.num_inputs;
        size_t *input_indices = flat_tt_add_children(t, ni, input_child, type);
        if (!input_indices) return 0;
        size_t output_idx = flat_tt_add_et(t, type->data.function.output);
        ByteBuffer *pb = t->failed ? NULL : flat_tt_params(t, 16);
        if (!pb) {
            free(input_indices);
            return 0;
        }
        write_varint(pb, ni);
        for (size_t i = 0; i < ni; i++)
            write_varint(pb, input_indices[i]);
        write_varint(pb, output_idx);
        free(input_indices);
        return flat_tt_commit(t, type, BEAST2_TAG_FOR_KIND[type->kind], pb);
    }

    /* Unknown type */
    return 0;
}

/* ---- Type table decoder ---- */

void type_table_result_free(TypeTableResult *r)
{
    for (size_t i = 0; i < r->count; i++) {
        if (r->types && r->types[i]) east_type_release(r->types[i]);
        if (r->type_values && r->type_values[i]) east_value_release(r->type_values[i]);
    }
    free(r->types);
    free(r->type_values);
}

/* Parsed entry before reconstruction */
typedef struct {
    uint8_t tag;
    size_t *child_indices;
    size_t num_children;
    char **names; /* for Struct/Variant */
} ParsedEntry;

/* Free phase-1 parsed entries (tolerates partially-filled arrays) */
static void parsed_entries_free(ParsedEntry *parsed, size_t count)
{
    if (!parsed) return;
    for (size_t i = 0; i < count; i++) {
        free(parsed[i].child_indices);
        if (parsed[i].names) {
            for (size_t j = 0; j < parsed[i].num_children; j++)
                free(parsed[i].names[j]);
            free(parsed[i].names);
        }
    }
    free(parsed);
}

/* ── Section skip-cache (#417) ───────────────────────────────────────
 * Every decode used to re-parse (and re-intern) the blob's whole type-table
 * section; for recursive schemas (IRType, EastTypeValueType, UIComponentType)
 * that parse dominates small-blob decode time. Sections are content-addressed
 * here: hash of the payload bytes plus a full memcmp on hit, so a corrupted
 * section misses and parses/fails exactly as before. Slots hold their own
 * retained refs; east_type_registry_clear() purges the cache (the type arena
 * frees types regardless of refcount). Single-thread contract (east.h). */

#define B2_TT_CACHE_SLOTS 64

typedef struct {
    uint8_t *payload; /* malloc'd copy of the section payload; NULL = empty */
    size_t payload_len;
    uint64_t hash;
    uint64_t age;
    TypeTableResult result; /* cache-owned refs */
} B2TTCacheSlot;

static B2TTCacheSlot g_tt_cache[B2_TT_CACHE_SLOTS];
static uint64_t g_tt_cache_age = 0;

/* The digest each recursive type id names in this process, so that a second
 * type whose table hashes to the same id is refused rather than taken for the
 * first. Its types die with the arena, so it is cleared with the cache. */
typedef struct {
    int64_t id;
    uint8_t digest[EAST_SHA256_DIGEST_SIZE];
} B2NamedId;

static B2NamedId *g_named_ids = NULL;
static size_t g_named_ids_len = 0;
static size_t g_named_ids_cap = 0;

void east_beast2_type_cache_clear(void)
{
    for (int i = 0; i < B2_TT_CACHE_SLOTS; i++) {
        if (!g_tt_cache[i].payload) continue;
        free(g_tt_cache[i].payload);
        type_table_result_free(&g_tt_cache[i].result);
        memset(&g_tt_cache[i], 0, sizeof(g_tt_cache[i]));
    }
    g_tt_cache_age = 0;
    free(g_named_ids);
    g_named_ids = NULL;
    g_named_ids_len = 0;
    g_named_ids_cap = 0;
    /* The zero-width answers name types by pointer, and the types go with
     * the registry this clear is part of. */
    b2_zero_width_memo_clear();
}

/* A digest in lowercase hex, as TypeScript's sha256Hex writes one. */
static void digest_hex(const uint8_t digest[EAST_SHA256_DIGEST_SIZE],
                       char hex[EAST_SHA256_HEX_SIZE])
{
    static const char digits[] = "0123456789abcdef";
    for (size_t i = 0; i < EAST_SHA256_DIGEST_SIZE; i++) {
        hex[2 * i] = digits[digest[i] >> 4];
        hex[2 * i + 1] = digits[digest[i] & 0xf];
    }
    hex[2 * EAST_SHA256_DIGEST_SIZE] = '\0';
}

int64_t b2_recursive_id_of_digest(const uint8_t digest[EAST_SHA256_DIGEST_SIZE])
{
    uint64_t head = 0;
    for (int i = 0; i < 8; i++)
        head = (head << 8) | digest[i];
    int64_t id = (int64_t)(head >> 2);
    for (size_t i = 0; i < g_named_ids_len; i++) {
        if (g_named_ids[i].id != id) continue;
        if (memcmp(g_named_ids[i].digest, digest, EAST_SHA256_DIGEST_SIZE) == 0) return id;
        /* TypeScript's words (recursiveIdFromDigest): the two would be taken
         * for one type. */
        char named[EAST_SHA256_HEX_SIZE], given[EAST_SHA256_HEX_SIZE];
        digest_hex(g_named_ids[i].digest, named);
        digest_hex(digest, given);
        char *msg =
            east_strfmt("Two recursive types have the id %lld: their type tables hash to %s and %s",
                        (long long)id, named, given);
        east_builtin_error(msg ? msg : "Two recursive types have one id");
        free(msg);
        return -1;
    }
    /* An id that cannot be registered would stand unguarded: refused. */
    void *grown = g_named_ids;
    size_t cap = g_named_ids_cap;
    if (!east_grow(&grown, &cap, g_named_ids_len < 16 ? 16 : g_named_ids_len + 1,
                   sizeof(B2NamedId))) {
        east_builtin_error("out of memory naming a recursive type");
        return -1;
    }
    g_named_ids = grown;
    g_named_ids_cap = cap;
    g_named_ids[g_named_ids_len].id = id;
    memcpy(g_named_ids[g_named_ids_len].digest, digest, EAST_SHA256_DIGEST_SIZE);
    g_named_ids_len++;
    return id;
}

int64_t east_type_structural_id(EastType *type)
{
    if (!type || type->kind != EAST_TYPE_RECURSIVE || !type->data.recursive.node) return -1;
    if (type->data.recursive.has_id) return type->data.recursive.id;

    Beast2FlatTypeTable table;
    flat_tt_init(&table);
    size_t root = flat_tt_add_et(&table, type);
    ByteBuffer *section = byte_buffer_new(256);
    bool written =
        section && write_type_table_section(root, &table, section) && !byte_buffer_failed(section);
    flat_tt_free(&table);
    if (!written) {
        /* Memory could not be had for the table: no id, and none kept, so a
         * later call tries again. */
        byte_buffer_free(section);
        east_builtin_error("out of memory naming a recursive type");
        return -1;
    }
    uint8_t digest[EAST_SHA256_DIGEST_SIZE];
    east_sha256(section->data, section->len, digest);
    byte_buffer_free(section);

    /* An id another type has is refused, the reason posted; none is kept. */
    int64_t id = b2_recursive_id_of_digest(digest);
    if (id < 0) return -1;
    type->data.recursive.id = id;
    type->data.recursive.has_id = true;
    return id;
}

/* Duplicate a parsed table with the copy holding its own retained refs.
 * root_type borrows into types[] (as in every TypeTableResult). */
static bool tt_result_copy_retained(const TypeTableResult *src, TypeTableResult *dst)
{
    dst->root_type = src->root_type;
    dst->count = src->count;
    dst->types = NULL;
    dst->type_values = NULL;
    if (src->count == 0) return true;
    dst->types = calloc(src->count, sizeof(EastType *));
    dst->type_values = calloc(src->count, sizeof(EastValue *));
    if (!dst->types || !dst->type_values) {
        free(dst->types);
        free(dst->type_values);
        memset(dst, 0, sizeof(*dst));
        return false;
    }
    for (size_t i = 0; i < src->count; i++) {
        dst->types[i] = src->types ? src->types[i] : NULL;
        if (dst->types[i]) east_type_retain(dst->types[i]);
        dst->type_values[i] = src->type_values ? src->type_values[i] : NULL;
        if (dst->type_values[i]) east_value_retain(dst->type_values[i]);
    }
    return true;
}

static TypeTableResult read_type_table_section_uncached(const uint8_t *data, size_t len,
                                                        size_t *offset);

TypeTableResult read_type_table_section(const uint8_t *data, size_t len, size_t *offset)
{
    /* Peek the section payload span for the cache key without consuming;
     * malformed headers fall through to the uncached path, which fails
     * exactly as before. */
    size_t peek = *offset;
    uint64_t header_byte_length;
    if (!read_varint_checked(data, len, &peek, &header_byte_length) ||
        header_byte_length > len - peek) {
        return read_type_table_section_uncached(data, len, offset);
    }
    const uint8_t *payload = data + peek;
    size_t payload_len = (size_t)header_byte_length;
    uint64_t hash = hash_byte_range(payload, payload_len, 0);

    for (int i = 0; i < B2_TT_CACHE_SLOTS; i++) {
        B2TTCacheSlot *slot = &g_tt_cache[i];
        if (!slot->payload || slot->hash != hash || slot->payload_len != payload_len) continue;
        if (memcmp(slot->payload, payload, payload_len) != 0) continue;
        TypeTableResult copy;
        if (!tt_result_copy_retained(&slot->result, &copy)) break; /* OOM: parse instead */
        slot->age = ++g_tt_cache_age;
        *offset = peek + payload_len;
        return copy;
    }

    TypeTableResult result = read_type_table_section_uncached(data, len, offset);
    if (!result.types || result.count == 0) return result; /* failed or empty — not cached */

    B2TTCacheSlot *victim = &g_tt_cache[0];
    for (int i = 0; i < B2_TT_CACHE_SLOTS; i++) {
        if (!g_tt_cache[i].payload) {
            victim = &g_tt_cache[i];
            break;
        }
        if (g_tt_cache[i].age < victim->age) victim = &g_tt_cache[i];
    }
    uint8_t *payload_copy = malloc(payload_len);
    if (!payload_copy) return result;
    TypeTableResult own;
    if (!tt_result_copy_retained(&result, &own)) {
        free(payload_copy);
        return result;
    }
    if (victim->payload) {
        free(victim->payload);
        type_table_result_free(&victim->result);
    }
    memcpy(payload_copy, payload, payload_len);
    victim->payload = payload_copy;
    victim->payload_len = payload_len;
    victim->hash = hash;
    victim->result = own;
    victim->age = ++g_tt_cache_age;
    return result;
}

/* Whether a walk over the table's types stays within BEAST2_MAX_DEPTH: every
 * walker over a type — equality, printing, a type's value, a type table of
 * its own — recurses as deep as the type nests, stopping only at a recursive
 * wrapper already on its path. A non-wrapper entry names only entries before
 * it or wrappers (one naming a later non-wrapper is refused here, as the
 * build below would refuse it), so the depth down to the first wrapper is one
 * pass; a walk then enters each wrapper at most once, going at most as deep
 * as its body before the next. So the deepest walk is no deeper than the
 * deepest entry plus every wrapper's body, which is what is held to the
 * bound — TypeScript's reader, whose reconstruction recurses the same way,
 * refuses a table deeper than its stack. Linear in the table; false, with the
 * refusal posted, past the bound, and false for a forward reference. */
static bool tt_depth_within_bound(const ParsedEntry *parsed, size_t count)
{
    size_t *depth = east_alloc_array(count, sizeof(size_t));
    if (!depth) return false;
    size_t deepest = 0;
    bool ok = true;
    for (size_t i = 0; ok && i < count; i++) {
        size_t d = 0;
        if (parsed[i].tag != BEAST2_TAG_RECURSIVE) {
            for (size_t j = 0; j < parsed[i].num_children; j++) {
                size_t c = parsed[i].child_indices[j];
                if (parsed[c].tag == BEAST2_TAG_RECURSIVE) {
                    if (d < 1) d = 1;
                } else if (c < i) {
                    if (d < depth[c]) d = depth[c];
                } else {
                    ok = false; /* names itself or a later entry, not through a wrapper */
                    break;
                }
            }
        }
        depth[i] = d + 1;
        if (depth[i] > deepest) deepest = depth[i];
    }
    size_t total = deepest;
    for (size_t i = 0; ok && i < count && total <= BEAST2_MAX_DEPTH; i++) {
        if (parsed[i].tag != BEAST2_TAG_RECURSIVE) continue;
        size_t node = parsed[i].child_indices[0];
        total += 1 + (parsed[node].tag == BEAST2_TAG_RECURSIVE ? 1 : depth[node]);
    }
    free(depth);
    if (ok && total > BEAST2_MAX_DEPTH) {
        char msg[128];
        snprintf(msg, sizeof msg, "beast2: the type table's types nest deeper than %d",
                 BEAST2_MAX_DEPTH);
        east_builtin_error(msg);
        ok = false;
    }
    return ok;
}

/* Whether no chain of Recursive wrappers, each the next one's node, comes
 * back round to a wrapper on it: such a wrapper stands for no type
 * (east_type_unwrap_recursive), as one whose node is itself does. Each
 * wrapper is followed once. */
static bool tt_wrapper_chains_end(const ParsedEntry *parsed, size_t count)
{
    /* 0: not looked at, 1: on the chain being followed, 2: reaches a type */
    uint8_t *state = east_calloc_array(count, 1);
    size_t *chain = east_alloc_array(count, sizeof(size_t));
    bool ok = state && chain;
    for (size_t i = 0; ok && i < count; i++) {
        if (parsed[i].tag != BEAST2_TAG_RECURSIVE || state[i]) continue;
        size_t n = 0;
        size_t at = i;
        while (parsed[at].tag == BEAST2_TAG_RECURSIVE && state[at] == 0) {
            state[at] = 1;
            chain[n++] = at;
            at = parsed[at].child_indices[0];
        }
        if (parsed[at].tag == BEAST2_TAG_RECURSIVE && state[at] == 1) ok = false;
        for (size_t k = 0; k < n; k++)
            state[chain[k]] = 2;
    }
    free(state);
    free(chain);
    return ok;
}

/* The members of a Struct or Variant entry, or the inputs of a Function: a
 * fresh array of the types the entry's children name, its first `n`; NULL
 * when memory cannot be had. */
static EastType **tt_child_types(const ParsedEntry *entry, EastType **types, size_t n)
{
    EastType **out = east_alloc_array(n, sizeof(EastType *));
    if (!out) return NULL;
    for (size_t j = 0; j < n; j++)
        out[j] = types[entry->child_indices[j]];
    return out;
}

/* The compound type an entry spells, from the types its children already
 * are; NULL when a constructor fails or memory cannot be had. */
static EastType *tt_build_compound(const ParsedEntry *entry, EastType **types)
{
    uint8_t tag = entry->tag;
    switch (tag) {
    case BEAST2_TAG_ARRAY:
        return east_array_type(types[entry->child_indices[0]]);
    case BEAST2_TAG_SET:
        return east_set_type(types[entry->child_indices[0]]);
    case BEAST2_TAG_REF:
        return east_ref_type(types[entry->child_indices[0]]);
    case BEAST2_TAG_VECTOR:
    case BEAST2_TAG_MATRIX: {
        /* A Vector's or Matrix's element is Float, Integer or Boolean, as
         * TypeScript's VectorType and MatrixType take; any other is refused
         * in their words. */
        EastTypeKind kind = tag == BEAST2_TAG_VECTOR ? EAST_TYPE_VECTOR : EAST_TYPE_MATRIX;
        EastType *elem = types[entry->child_indices[0]];
        if (!east_tensor_element_type_ok(kind, elem)) return NULL;
        return kind == EAST_TYPE_VECTOR ? east_vector_type(elem) : east_matrix_type(elem);
    }
    case BEAST2_TAG_DICT:
        return east_dict_type(types[entry->child_indices[0]], types[entry->child_indices[1]]);
    case BEAST2_TAG_STRUCT:
    case BEAST2_TAG_VARIANT: {
        size_t n = entry->num_children;
        EastType **members = tt_child_types(entry, types, n);
        if (!members) return NULL;
        EastType *built = tag == BEAST2_TAG_STRUCT
                              ? east_struct_type((const char **)entry->names, members, n)
                              : east_variant_type((const char **)entry->names, members, n);
        free(members);
        return built;
    }
    case BEAST2_TAG_FUNCTION:
    case BEAST2_TAG_ASYNC_FN: {
        size_t ni = entry->num_children - 1;
        EastType **inputs = tt_child_types(entry, types, ni);
        if (!inputs) return NULL;
        EastType *output = types[entry->child_indices[ni]];
        EastType *built = tag == BEAST2_TAG_FUNCTION ? east_function_type(inputs, ni, output)
                                                     : east_async_function_type(inputs, ni, output);
        free(inputs);
        return built;
    }
    default:
        return NULL;
    }
}

static TypeTableResult read_type_table_section_uncached(const uint8_t *data, size_t len,
                                                        size_t *offset)
{
    /* Input bytes are untrusted: every varint is bounds-checked, every
     * child/root index is validated against entry_count, and child-count
     * fields are bounded by the bytes remaining in the header so the
     * per-entry allocations cannot overflow. On malformed input, *offset
     * is clamped to len so subsequent section reads fail fast. */
    TypeTableResult result = {NULL, NULL, NULL, 0};
    ParsedEntry *parsed = NULL;
    EastType **types = NULL;
    uint64_t entry_count = 0;

    uint64_t header_byte_length;
    if (!read_varint_checked(data, len, offset, &header_byte_length)) goto fail;
    if (header_byte_length > len - *offset) goto fail;
    size_t header_start = *offset;
    size_t header_end = *offset + (size_t)header_byte_length;

    uint64_t root_idx;
    if (!read_varint_checked(data, header_end, offset, &root_idx)) goto fail;
    if (!read_varint_checked(data, header_end, offset, &entry_count)) goto fail;

    /* A table names its root among its entries, so one with none names no
     * type — TypeScript's reader refuses it (its root index is out of
     * range), and no writer writes one. */
    if (entry_count == 0) goto fail;

    /* Each entry occupies at least 1 byte (its tag) */
    if (entry_count > header_end - *offset) goto fail;

    /* Phase 1: Parse raw entries */
    parsed = calloc((size_t)entry_count, sizeof(ParsedEntry));
    if (!parsed) goto fail;
    for (uint64_t i = 0; i < entry_count; i++) {
        if (*offset >= header_end) goto fail;
        uint8_t tag = data[(*offset)++];
        parsed[i].tag = tag;

        if (tag <= BEAST2_TAG_NEVER) {
            /* Primitives: no params */
        } else if (tag == BEAST2_TAG_ARRAY || tag == BEAST2_TAG_SET || tag == BEAST2_TAG_REF ||
                   tag == BEAST2_TAG_VECTOR || tag == BEAST2_TAG_MATRIX ||
                   tag == BEAST2_TAG_RECURSIVE) {
            /* Single child index */
            uint64_t child;
            if (!read_varint_checked(data, header_end, offset, &child)) goto fail;
            parsed[i].num_children = 1;
            parsed[i].child_indices = malloc(sizeof(size_t));
            if (!parsed[i].child_indices) goto fail;
            parsed[i].child_indices[0] = (size_t)child;
        } else if (tag == BEAST2_TAG_DICT) {
            uint64_t key, val;
            if (!read_varint_checked(data, header_end, offset, &key)) goto fail;
            if (!read_varint_checked(data, header_end, offset, &val)) goto fail;
            parsed[i].num_children = 2;
            parsed[i].child_indices = malloc(2 * sizeof(size_t));
            if (!parsed[i].child_indices) goto fail;
            parsed[i].child_indices[0] = (size_t)key;
            parsed[i].child_indices[1] = (size_t)val;
        } else if (tag == BEAST2_TAG_STRUCT || tag == BEAST2_TAG_VARIANT) {
            uint64_t n;
            if (!read_varint_checked(data, header_end, offset, &n)) goto fail;
            /* Each field needs >= 2 bytes (name-length varint + index varint) */
            if (n > (header_end - *offset) / 2) goto fail;
            parsed[i].num_children = (size_t)n;
            if (n > 0) {
                parsed[i].child_indices = calloc((size_t)n, sizeof(size_t));
                parsed[i].names = calloc((size_t)n, sizeof(char *));
                if (!parsed[i].child_indices || !parsed[i].names) goto fail;
            }
            for (uint64_t j = 0; j < n; j++) {
                size_t name_len;
                parsed[i].names[j] = b2_read_string_varint(data, header_end, offset, &name_len);
                if (!parsed[i].names[j]) goto fail;
                uint64_t child;
                if (!read_varint_checked(data, header_end, offset, &child)) goto fail;
                parsed[i].child_indices[j] = (size_t)child;
            }
        } else if (tag == BEAST2_TAG_FUNCTION || tag == BEAST2_TAG_ASYNC_FN) {
            uint64_t ni;
            if (!read_varint_checked(data, header_end, offset, &ni)) goto fail;
            /* Each input index needs >= 1 byte */
            if (ni > header_end - *offset) goto fail;
            parsed[i].num_children = (size_t)(ni + 1); /* inputs + output */
            parsed[i].child_indices = calloc((size_t)ni + 1, sizeof(size_t));
            if (!parsed[i].child_indices) goto fail;
            for (uint64_t j = 0; j <= ni; j++) { /* inputs, then output */
                uint64_t child;
                if (!read_varint_checked(data, header_end, offset, &child)) goto fail;
                parsed[i].child_indices[j] = (size_t)child;
            }
        } else {
            /* Unknown tag byte */
            goto fail;
        }

        /* Validate all child indices up front: they index types[entry_count] */
        for (size_t j = 0; j < parsed[i].num_children; j++) {
            if (parsed[i].child_indices[j] >= entry_count) goto fail;
        }
    }

    /* The entries fill the section exactly: bytes left over mean the section
     * is not the table its length says, and what follows it is not where it
     * says either. Refused in TypeScript's words, its offsets the section's. */
    if (*offset != header_end) {
        char msg[96];
        snprintf(msg, sizeof msg, "Type table size mismatch: expected offset %zu, got %zu",
                 (size_t)header_byte_length, *offset - header_start);
        east_builtin_error(msg);
        goto fail;
    }

    /* Validate root index now that entry_count is known */
    if (root_idx >= entry_count) goto fail;

    /* Nothing below — nor any walk over the types built — may recurse deeper
     * than the bound, and no wrapper chain may close on itself. */
    if (!tt_depth_within_bound(parsed, (size_t)entry_count)) goto fail;
    if (!tt_wrapper_chains_end(parsed, (size_t)entry_count)) goto fail;

    /* Phase 2: Reconstruct EastType* array */
    types = calloc((size_t)entry_count, sizeof(EastType *));
    if (!types) goto fail;

    /* First pass: allocate Recursive wrappers and primitive singletons */
    for (size_t i = 0; i < (size_t)entry_count; i++) {
        if (parsed[i].tag == BEAST2_TAG_RECURSIVE) {
            types[i] = east_recursive_type_new();
            if (!types[i]) goto fail;
        } else if (parsed[i].tag <= BEAST2_TAG_NEVER) {
            /* Map tag → primitive singleton */
            static EastType *primitives[8];
            static int prim_init = 0;
            if (!prim_init) {
                primitives[BEAST2_TAG_NULL] = &east_null_type;
                primitives[BEAST2_TAG_STRING] = &east_string_type;
                primitives[BEAST2_TAG_INTEGER] = &east_integer_type;
                primitives[BEAST2_TAG_FLOAT] = &east_float_type;
                primitives[BEAST2_TAG_BOOLEAN] = &east_boolean_type;
                primitives[BEAST2_TAG_DATETIME] = &east_datetime_type;
                primitives[BEAST2_TAG_BLOB] = &east_blob_type;
                primitives[BEAST2_TAG_NEVER] = &east_never_type;
                prim_init = 1;
            }
            types[i] = primitives[parsed[i].tag];
            east_type_retain(types[i]);
        }
    }

    /* Second pass: build compound types (all children already exist or are Recursive wrappers) */
    for (size_t i = 0; i < (size_t)entry_count; i++) {
        if (types[i]) continue; /* already handled (primitive or recursive wrapper) */

        /* Children must already be built: the encoder's DFS places children
         * at lower indices (Recursive wrappers were allocated in pass 1).
         * A forward reference here means malformed input. */
        for (size_t j = 0; j < parsed[i].num_children; j++) {
            if (!types[parsed[i].child_indices[j]]) goto fail;
        }

        /* A variant's tags are its cases' places in East's order, which the
         * table lists them in: one listing them otherwise — as a TypeScript
         * East before #1574 wrote a case named like an integer — is refused,
         * as east_variant_type would sort it into a type whose tags name
         * other cases. */
        if (parsed[i].tag == BEAST2_TAG_VARIANT &&
            !east_variant_cases_in_order((const char *const *)parsed[i].names,
                                         parsed[i].num_children))
            goto fail;
        types[i] = tt_build_compound(&parsed[i], types);
        if (!types[i]) goto fail; /* constructor failed (OOM) */
    }

    /* Fixup: set inner type for Recursive wrappers.
     *
     * This may call east_recursive_type_intern which, on the second+ decode
     * in the same process, returns a canonical Recursive pointer DIFFERENT
     * from the freshly-allocated wrapper. In that case the compound types
     * built in the second pass still hold the stale wrapper pointer via
     * their internal data.function.output / data.struct_.fields[i].type
     * etc. We track which indices had their Recursive replaced so we can
     * rebuild stale compounds in pass 4.
     *
     * A wrapper whose node is itself a wrapper — a chain, which TypeScript
     * writes for RecursiveType(self => RecursiveType(...)) — is left as it
     * is built, not interned: interning compares it with every recursive
     * type interned before it, the links of a chain each a level deeper, so
     * a table of N links would take time growing as N^4. The wrapper at the
     * chain's end, whose node is a type, is interned as any other; a type
     * holding a link is compared by structure wherever it is compared. */
    bool any_rec_replaced = false;
    for (size_t i = 0; i < (size_t)entry_count; i++) {
        if (parsed[i].tag == BEAST2_TAG_RECURSIVE) {
            size_t inner_idx = parsed[i].child_indices[0];
            /* A wrapper with no inner node poisons every consumer. Neither
             * case is reached — tt_wrapper_chains_end refuses a wrapper that
             * names itself, and every entry is built above — but a table
             * that came here would be refused, its reason posted. */
            if (inner_idx == i || !types[inner_idx]) {
                char msg[96];
                snprintf(msg, sizeof msg,
                         "beast2: the type table's Recursive entry %zu names no type", i);
                east_builtin_error(msg);
                goto fail;
            }
            east_recursive_type_set(types[i], types[inner_idx]);
            /* Retain inner: the table will release types[inner_idx] separately,
             * and the wrapper will also release it during its own cleanup.
             * The extra retain balances the table's release. */
            east_type_retain(types[inner_idx]);
            if (parsed[inner_idx].tag == BEAST2_TAG_RECURSIVE) continue; /* a chain's link */
            EastType *interned = east_recursive_type_intern(types[i]);
            if (interned != types[i]) {
                /* Intern returned a pre-existing canonical — the wrapper we
                 * built is now orphaned, but compound types built in pass 2
                 * still reference it. Release our original and retain the
                 * canonical. Pass 4 will rebuild the stale compounds. */
                east_type_retain(interned);
                east_type_release(types[i]);
                types[i] = interned;
                any_rec_replaced = true;
            }
        }
    }

    /* Pass 4: canonicalization.
     *
     * If pass 3 replaced any Recursive wrapper with a canonical pointer from
     * a previous decode, compound types built in pass 2 still internally
     * reference the stale wrapper. Rebuild them in forward index order so
     * each compound's children (at lower indices, already rebuilt this pass,
     * or Recursive wrappers already canonical after pass 3) are canonical.
     *
     * The TS encoder's flat_tt DFS guarantees children appear at lower
     * indices than their parents (except Recursive wrappers, which are
     * allocated in pass 1 and canonical after pass 3), so a single forward
     * pass is sufficient. */
    if (any_rec_replaced) {
        for (size_t i = 0; i < (size_t)entry_count; i++) {
            uint8_t tag = parsed[i].tag;
            if (tag == BEAST2_TAG_RECURSIVE || tag <= BEAST2_TAG_NEVER)
                continue; /* primitives and recursives are canonical */

            EastType *old = types[i];
            EastType *rebuilt = tt_build_compound(&parsed[i], types);
            if (!rebuilt) goto fail; /* constructor failed (OOM) */

            if (rebuilt != old) {
                east_type_release(old);
                types[i] = rebuilt;
            } else {
                /* rebuilt == old: the constructor returned the existing
                 * pointer (already canonical). Constructors retain on
                 * success, so release the extra retain. */
                east_type_release(rebuilt);
            }
        }
    }

    /* Type values array is no longer needed — beast2 decode stores type
     * indices as integers, and type_cache_get resolves them directly to
     * EastType* via the types[] array.  This eliminates the ~190ms cost
     * of east_type_to_value for every type table entry. */
    EastValue **type_values = NULL;

    parsed_entries_free(parsed, (size_t)entry_count);

    result.root_type = types[root_idx];
    east_type_retain(result.root_type);
    result.types = types;
    result.type_values = type_values;
    result.count = (size_t)entry_count;
    return result;

fail:
    parsed_entries_free(parsed, (size_t)entry_count);
    if (types) {
        for (size_t i = 0; i < (size_t)entry_count; i++) {
            if (types[i]) east_type_release(types[i]);
        }
        free(types);
    }
    /* Poison the cursor so subsequent section reads fail fast too */
    *offset = len;
    return (TypeTableResult){NULL, NULL, NULL, 0};
}

/* ---- DFS encoder: EastValue* (EastTypeValue) → flat table ---- */

size_t flat_tt_add_etv(Beast2FlatTypeTable *t, EastValue *etv)
{
    if (!etv || etv->kind != EAST_VAL_VARIANT) return 0;

    /* Fast path: pointer-identity dedup on ETV */
    int existing = flat_tt_etv_find(t, etv);
    if (existing >= 0) return (size_t)existing;

    /* Convert ETV to EastType* (interned — stable type_id for recursive types)
     * and add via the ET path. Pointer dedup in flat_tt_add_et handles matching
     * against existing entries because interned types share canonical pointers. */
    EastType *type = east_type_from_value(etv);
    if (!type) return 0;

    size_t idx = flat_tt_add_et(t, type);
    flat_tt_etv_add(t, etv, idx);
    east_type_release(type);
    return idx;
}

/* Write type table section: [varint header_len] [varint root_idx] [varint count] [entries...] */
bool write_type_table_section(size_t root_idx, Beast2FlatTypeTable *t, ByteBuffer *buf)
{
    if (t->failed) return false;
    ByteBuffer *hdr = byte_buffer_new(256);
    if (!hdr) {
        t->failed = true;
        return false;
    }
    write_varint(hdr, root_idx);
    write_varint(hdr, t->count);
    for (size_t i = 0; i < t->count; i++) {
        byte_buffer_write_bytes(hdr, &t->entries[i].tag, 1);
        if (t->entries[i].params_len > 0)
            byte_buffer_write_bytes(hdr, t->entries[i].params, t->entries[i].params_len);
    }
    if (byte_buffer_failed(hdr)) {
        t->failed = true;
        byte_buffer_free(hdr);
        return false;
    }
    write_varint(buf, hdr->len);
    byte_buffer_write_bytes(buf, hdr->data, hdr->len);
    byte_buffer_free(hdr);
    return true;
}
