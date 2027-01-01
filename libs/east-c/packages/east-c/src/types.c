#include "east/types.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/values.h"
#include "east/type_of_type.h"
#include "east/serialization.h"

#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/*  Primitive type singletons (ref_count = -1: never freed)           */
/* ------------------------------------------------------------------ */

EastType east_never_type = {.kind = EAST_TYPE_NEVER, .ref_count = -1, .type_id = 0, .data = {0}};
EastType east_null_type = {.kind = EAST_TYPE_NULL, .ref_count = -1, .type_id = 1, .data = {0}};
EastType east_boolean_type = {
    .kind = EAST_TYPE_BOOLEAN, .ref_count = -1, .type_id = 2, .data = {0}};
EastType east_integer_type = {
    .kind = EAST_TYPE_INTEGER, .ref_count = -1, .type_id = 3, .data = {0}};
EastType east_float_type = {.kind = EAST_TYPE_FLOAT, .ref_count = -1, .type_id = 4, .data = {0}};
EastType east_string_type = {.kind = EAST_TYPE_STRING, .ref_count = -1, .type_id = 5, .data = {0}};
EastType east_datetime_type = {
    .kind = EAST_TYPE_DATETIME, .ref_count = -1, .type_id = 6, .data = {0}};
EastType east_blob_type = {.kind = EAST_TYPE_BLOB, .ref_count = -1, .type_id = 7, .data = {0}};

/* ------------------------------------------------------------------ */
/*  Type arena + interning (mirrors TS types.ts hashCombine + intern)  */
/*                                                                     */
/*  Interned types are immortal (ref_count=-1), allocated from a       */
/*  page-based arena.  No individual frees, no cascade-release bugs.   */
/*  The arena is freed as a whole in east_type_registry_clear().       */
/* ------------------------------------------------------------------ */

static int64_t g_next_type_id = 8; /* 0-7 reserved for primitive singletons */

/* Page-based arena — stable pointers, never realloc'd */
#define TYPE_ARENA_PAGE_SIZE 4096
typedef struct TypeArenaPage {
    struct TypeArenaPage *next;
    size_t used;
    uint8_t data[TYPE_ARENA_PAGE_SIZE];
} TypeArenaPage;
static TypeArenaPage *g_type_arena = NULL;

/* A zeroed type of `kind` from the arena; NULL when a new page cannot be had.
 * Constructors take it last, once everything else the type needs is in hand,
 * so a failure never leaves a half-built type in the arena. */
static EastType *arena_alloc_type(EastTypeKind kind)
{
    TypeArenaPage *page = g_type_arena;
    while (page && page->used + sizeof(EastType) > TYPE_ARENA_PAGE_SIZE)
        page = page->next;
    if (!page) {
        page = calloc(1, sizeof(TypeArenaPage));
        if (!page) return NULL;
        page->next = g_type_arena;
        g_type_arena = page;
    }
    EastType *t = (EastType *)(page->data + page->used);
    page->used += sizeof(EastType);
    memset(t, 0, sizeof(EastType));
    t->kind = kind;
    t->ref_count = -1; /* immortal — east_type_retain/release are no-ops */
    t->type_id = g_next_type_id++;
    return t;
}


/* ---- Hash-based intern table (FNV-1a, open addressing) ---- */

static inline uint32_t hash_combine(uint32_t h, uint32_t v)
{
    return (h ^ v) * 0x01000193u;
}

static inline uint32_t hash_string(const char *s)
{
    uint32_t h = 2166136261u;
    while (*s) {
        h ^= (uint8_t)*s++;
        h *= 0x01000193u;
    }
    return h;
}

typedef struct {
    uint32_t hash;
    EastType *type;
} InternSlot;
static InternSlot *g_intern_table = NULL;
static size_t g_intern_cap = 0; /* a power of two; 0 before the first type */
static size_t g_intern_count = 0;

/* Room in the intern table for one more type: the table grows, doubling,
 * once it is 70% full. False when the larger table cannot be had, with the
 * table as it was — a constructor asks before it builds anything, so a type
 * it makes always goes in. */
static bool intern_reserve(void)
{
    if (g_intern_table && g_intern_count * 10 < g_intern_cap * 7) return true;
    size_t new_cap = 64;
    if (g_intern_cap && !east_size_mul(g_intern_cap, 2, &new_cap)) return false;
    InternSlot *nt = east_calloc_array(new_cap, sizeof(InternSlot));
    if (!nt) return false;
    size_t mask = new_cap - 1;
    for (size_t i = 0; i < g_intern_cap; i++)
        if (g_intern_table[i].type) {
            size_t h = g_intern_table[i].hash & mask;
            while (nt[h].type)
                h = (h + 1) & mask;
            nt[h] = g_intern_table[i];
        }
    free(g_intern_table);
    g_intern_table = nt;
    g_intern_cap = new_cap;
    return true;
}

static EastType *intern_find(uint32_t hash, bool (*verify)(EastType *, const void *),
                             const void *ctx)
{
    if (!g_intern_table) return NULL;
    size_t mask = g_intern_cap - 1;
    size_t h = hash & mask;
    for (;;) {
        if (!g_intern_table[h].type) return NULL;
        if (g_intern_table[h].hash == hash && verify(g_intern_table[h].type, ctx))
            return g_intern_table[h].type;
        h = (h + 1) & mask;
    }
}

/* Inserts a type the table has room for (intern_reserve). */
static void intern_put(uint32_t hash, EastType *type)
{
    size_t mask = g_intern_cap - 1;
    size_t h = hash & mask;
    while (g_intern_table[h].type)
        h = (h + 1) & mask;
    g_intern_table[h] = (InternSlot){hash, type};
    g_intern_count++;
}

/* Frees the names of the first `n` fields and the array. */
static void fields_free(EastTypeField *fields, size_t n)
{
    if (!fields) return;
    for (size_t i = 0; i < n; i++)
        free(fields[i].name);
    free(fields);
}

/* `count` fields copied from `names` and `types`, each name its own copy;
 * NULL for no fields, and NULL with *failed set when memory cannot be had. */
static EastTypeField *fields_copy(const char **names, EastType **types, size_t count, bool *failed)
{
    *failed = false;
    if (count == 0) return NULL;
    EastTypeField *fields = east_calloc_array(count, sizeof(EastTypeField));
    if (!fields) {
        *failed = true;
        return NULL;
    }
    for (size_t i = 0; i < count; i++) {
        fields[i].name = strdup(names[i]);
        if (!fields[i].name) {
            fields_free(fields, i);
            *failed = true;
            return NULL;
        }
        fields[i].type = types[i]; /* no retain — immortal children */
    }
    return fields;
}

/* ---- Recursive type intern (the intern table, by shape) ---- */

/* The comparisons the constructors make while they place a type: a recursive
 * type against one interned before it, and two case names while a variant's
 * cases are put in order (east_type_compares). */
static size_t g_type_compares = 0;

size_t east_type_compares(void)
{
    return g_type_compares;
}

/* The kind of a member type, as a recursive type's hash reads it. */
static uint32_t shape_kind(const EastType *t)
{
    return t ? (uint32_t)t->kind : 0xffu;
}

/* A recursive wrapper's hash in the intern table: its node's kind, the node's
 * member names, and the kinds of the types it holds. Two wrappers
 * east_type_equal holds equal unfold to one tree, so they hash alike; and the
 * hash reads the node and its members only, never into them, so it costs the
 * node's width. A recursive type's id cannot be the key: it hashes the type's
 * table, and a type spelled with a wrapper inside its own body — equal, under
 * east_type_equal, to the type without it — writes another table. */
static uint32_t recursive_shape_hash(const EastType *rec)
{
    uint32_t h = hash_combine(0x12, 0);
    const EastType *node = rec->data.recursive.node;
    if (!node) return h;
    h = hash_combine(h, (uint32_t)node->kind);
    switch (node->kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
        h = hash_combine(h, shape_kind(node->data.element));
        break;
    case EAST_TYPE_DICT:
        h = hash_combine(h, shape_kind(node->data.dict.key));
        h = hash_combine(h, shape_kind(node->data.dict.value));
        break;
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT: {
        bool is_struct = node->kind == EAST_TYPE_STRUCT;
        const EastTypeField *fields =
            is_struct ? node->data.struct_.fields : node->data.variant.cases;
        size_t n = is_struct ? node->data.struct_.num_fields : node->data.variant.num_cases;
        h = hash_combine(h, (uint32_t)n);
        for (size_t i = 0; i < n; i++) {
            h = hash_combine(h, hash_string(fields[i].name));
            h = hash_combine(h, shape_kind(fields[i].type));
        }
        break;
    }
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        h = hash_combine(h, (uint32_t)node->data.function.num_inputs);
        for (size_t i = 0; i < node->data.function.num_inputs; i++)
            h = hash_combine(h, shape_kind(node->data.function.inputs[i]));
        h = hash_combine(h, shape_kind(node->data.function.output));
        break;
    default:
        break;
    }
    return h;
}

static bool verify_recursive(EastType *c, const void *ctx)
{
    if (c->kind != EAST_TYPE_RECURSIVE) return false;
    g_type_compares++;
    return east_type_equal(c, (EastType *)ctx);
}

EastType *east_recursive_type_intern(EastType *rec)
{
    if (!rec || rec->kind != EAST_TYPE_RECURSIVE) return rec;
    /* No two interned wrappers are equal, so at most one answers: the one a
     * scan of every interned wrapper in turn would find. */
    uint32_t h = recursive_shape_hash(rec);
    EastType *canonical = intern_find(h, verify_recursive, rec);
    if (canonical) return canonical;
    /* No room for it: it stands uninterned — a type equal to it later is not
     * mapped onto it, but every reader compares types by structure. */
    if (!intern_reserve()) return rec;
    intern_put(h, rec);
    return rec; /* this IS the canonical */
}

/* ---- Cleanup ---- */

/* Free heap-allocated children of an arena type (field names, arrays, etc.)
 * Does NOT free the type itself (it's arena-allocated). */
static void type_free_children(EastType *t)
{
    switch (t->kind) {
    case EAST_TYPE_STRUCT:
        for (size_t i = 0; i < t->data.struct_.num_fields; i++)
            free(t->data.struct_.fields[i].name);
        free(t->data.struct_.fields);
        break;
    case EAST_TYPE_VARIANT:
        /* The shared nullary-case values borrow cases[i].name, so they have to
         * go before it does. */
        east_variant_type_free_shared_cases(t);
        for (size_t i = 0; i < t->data.variant.num_cases; i++)
            free(t->data.variant.cases[i].name);
        free(t->data.variant.cases);
        free(t->data.variant.tag_slots);
        break;
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        free(t->data.function.inputs);
        break;
    default:
        break;
    }
}

void east_type_registry_clear(void)
{
    /* Purge the beast2 type-section cache first — its slots retain
     * arena-backed types (and type values) that the arena free below
     * invalidates regardless of refcount (#417). */
    east_beast2_type_cache_clear();

    /* Free type_of_type globals before arena (they hold refs to arena types) */
    east_type_of_type_free();

    /* Walk arena pages and free heap children of each type */
    for (TypeArenaPage *page = g_type_arena; page; page = page->next) {
        size_t offset = 0;
        while (offset + sizeof(EastType) <= page->used) {
            EastType *t = (EastType *)(page->data + offset);
            type_free_children(t);
            offset += sizeof(EastType);
        }
    }

    /* Free arena pages */
    TypeArenaPage *page = g_type_arena;
    while (page) {
        TypeArenaPage *next = page->next;
        free(page);
        page = next;
    }
    g_type_arena = NULL;

    /* The intern table — recursive wrappers among the rest — names arena
     * types the page sweep above has reclaimed: only the table goes. */
    free(g_intern_table);
    g_intern_table = NULL;
    g_intern_cap = 0;
    g_intern_count = 0;

    g_next_type_id = 8;
}

/* ---- Intern verify helpers ---- */

typedef struct {
    EastTypeKind kind;
    EastType *elem;
} VerifyElemCtx;
static bool verify_elem(EastType *c, const void *ctx)
{
    const VerifyElemCtx *v = ctx;
    return c->kind == v->kind && c->data.element == v->elem;
}

typedef struct {
    EastType *key;
    EastType *val;
} VerifyDictCtx;
static bool verify_dict(EastType *c, const void *ctx)
{
    const VerifyDictCtx *v = ctx;
    return c->kind == EAST_TYPE_DICT && c->data.dict.key == v->key && c->data.dict.value == v->val;
}

typedef struct {
    const char **names;
    EastType **types;
    size_t count;
    EastTypeKind kind;
} VerifyFieldsCtx;
static bool verify_fields(EastType *c, const void *ctx)
{
    const VerifyFieldsCtx *v = ctx;
    if (c->kind != v->kind) return false;
    size_t n = v->kind == EAST_TYPE_STRUCT ? c->data.struct_.num_fields : c->data.variant.num_cases;
    if (n != v->count) return false;
    EastTypeField *fields =
        v->kind == EAST_TYPE_STRUCT ? c->data.struct_.fields : c->data.variant.cases;
    for (size_t i = 0; i < n; i++) {
        if (strcmp(fields[i].name, v->names[i]) != 0) return false;
        if (fields[i].type != v->types[i]) return false;
    }
    return true;
}

typedef struct {
    EastTypeKind kind;
    EastType **inputs;
    size_t ni;
    EastType *output;
} VerifyFnCtx;
static bool verify_fn(EastType *c, const void *ctx)
{
    const VerifyFnCtx *v = ctx;
    if (c->kind != v->kind || c->data.function.num_inputs != v->ni ||
        c->data.function.output != v->output)
        return false;
    for (size_t i = 0; i < v->ni; i++)
        if (c->data.function.inputs[i] != v->inputs[i]) return false;
    return true;
}

/* ------------------------------------------------------------------ */
/*  Constructors                                                       */
/* ------------------------------------------------------------------ */

/* The constructors below return NULL when memory cannot be had, and when a
 * child they are given is NULL — the failure of the constructor that made
 * it — so a type built from nested calls fails as a whole. */

static EastType *intern_elem_type(EastTypeKind kind, uint32_t tag, EastType *elem)
{
    if (!elem) return NULL;
    uint32_t h = hash_combine(tag, (uint32_t)elem->type_id);
    VerifyElemCtx ctx = {kind, elem};
    EastType *cached = intern_find(h, verify_elem, &ctx);
    if (cached) return cached;
    if (!intern_reserve()) return NULL;
    EastType *t = arena_alloc_type(kind);
    if (!t) return NULL;
    t->data.element = elem; /* no retain — all types are immortal */
    intern_put(h, t);
    return t;
}

EastType *east_array_type(EastType *elem)
{
    return intern_elem_type(EAST_TYPE_ARRAY, 0x41, elem);
}
EastType *east_set_type(EastType *elem)
{
    return intern_elem_type(EAST_TYPE_SET, 0x53, elem);
}

EastType *east_dict_type(EastType *key, EastType *val)
{
    if (!key || !val) return NULL;
    uint32_t h = hash_combine(0x44, (uint32_t)key->type_id);
    h = hash_combine(h, (uint32_t)val->type_id);
    VerifyDictCtx ctx = {key, val};
    EastType *cached = intern_find(h, verify_dict, &ctx);
    if (cached) return cached;
    if (!intern_reserve()) return NULL;
    EastType *t = arena_alloc_type(EAST_TYPE_DICT);
    if (!t) return NULL;
    t->data.dict.key = key;
    t->data.dict.value = val;
    intern_put(h, t);
    return t;
}

EastType *east_struct_type(const char **names, EastType **types, size_t count)
{
    /* Hash field names + child type_ids for intern lookup */
    uint32_t h = hash_combine(0x09, (uint32_t)count);
    for (size_t i = 0; i < count; i++) {
        if (!names[i] || !types[i]) return NULL;
        h = hash_combine(h, hash_string(names[i]));
        h = hash_combine(h, (uint32_t)types[i]->type_id);
    }
    VerifyFieldsCtx ctx = {names, types, count, EAST_TYPE_STRUCT};
    EastType *cached = intern_find(h, verify_fields, &ctx);
    if (cached) return cached;

    if (!intern_reserve()) return NULL;
    bool failed;
    EastTypeField *fields = fields_copy(names, types, count, &failed);
    if (failed) return NULL;
    EastType *t = arena_alloc_type(EAST_TYPE_STRUCT);
    if (!t) {
        fields_free(fields, count);
        return NULL;
    }
    t->data.struct_.fields = fields;
    t->data.struct_.num_fields = count;
    intern_put(h, t);
    return t;
}

/* A variant's case, and where it was given, while the cases are put in
 * order. */
typedef struct {
    const char *name;
    EastType *type;
    size_t at;
} VariantCaseAt;

/* By name, as strings by code point — and by where each was given when two
 * are named alike, so they keep the order they came in. */
static int variant_case_order(const void *a, const void *b)
{
    const VariantCaseAt *x = a, *y = b;
    g_type_compares++;
    int order = strcmp(x->name, y->name);
    if (order != 0) return order;
    return x->at < y->at ? -1 : x->at > y->at ? 1 : 0;
}

EastType *east_variant_type(const char **names, EastType **types, size_t count)
{
    /* The cases in East's order, BEFORE hashing (matching TS VariantType):
     * by name, as strings by code point, two named alike in the order they
     * came in. Cases already in that order — as a type table or type value
     * lists them — are taken as they are, at a comparison each; any others
     * are sorted, in time growing as count log count. */
    for (size_t i = 0; i < count; i++)
        if (!names[i] || !types[i]) return NULL;
    bool ascending = true;
    for (size_t i = 1; ascending && i < count; i++) {
        g_type_compares++;
        ascending = strcmp(names[i - 1], names[i]) <= 0;
    }
    const char **sorted_names = names;
    EastType **sorted_types = types;
    if (!ascending) {
        sorted_names = east_alloc_array(count, sizeof(char *));
        sorted_types = east_alloc_array(count, sizeof(EastType *));
        VariantCaseAt *tmp = east_alloc_array(count, sizeof(VariantCaseAt));
        if (!sorted_names || !sorted_types || !tmp) {
            free(sorted_names);
            free(sorted_types);
            free(tmp);
            return NULL;
        }
        for (size_t i = 0; i < count; i++)
            tmp[i] = (VariantCaseAt){names[i], types[i], i};
        qsort(tmp, count, sizeof(VariantCaseAt), variant_case_order);
        for (size_t i = 0; i < count; i++) {
            sorted_names[i] = tmp[i].name;
            sorted_types[i] = tmp[i].type;
        }
        free(tmp);
    }

    uint32_t h = hash_combine(0x08, (uint32_t)count);
    for (size_t i = 0; i < count; i++) {
        h = hash_combine(h, hash_string(sorted_names[i]));
        h = hash_combine(h, (uint32_t)sorted_types[i]->type_id);
    }
    VerifyFieldsCtx ctx = {sorted_names, sorted_types, count, EAST_TYPE_VARIANT};
    EastType *cached = intern_find(h, verify_fields, &ctx);
    if (cached) {
        if (!ascending) {
            free(sorted_names);
            free(sorted_types);
        }
        return cached;
    }

    // Build tag→idx hash side-table. Open addressing, linear probe, load
    // factor ≤ 0.5. Capacity is the next power of two ≥ 2*count (min 2).
    // The slots alias cases[i].name (not owned) so no extra allocation per
    // case-name. Cleaned up in the type destructor alongside `cases`.
    // Everything is in hand before the arena gives the type its slot.
    bool failed = !intern_reserve();
    EastTypeField *cases = NULL;
    if (!failed) cases = fields_copy(sorted_names, sorted_types, count, &failed);
    struct EastVariantCaseSlot *slots = NULL;
    size_t cap = 2;
    if (!failed && count > 0) {
        failed = count > SIZE_MAX / 4;
        while (!failed && cap < count * 2)
            cap <<= 1;
        if (!failed) slots = east_calloc_array(cap, sizeof(struct EastVariantCaseSlot));
        failed = failed || !slots;
    }
    EastType *t = failed ? NULL : arena_alloc_type(EAST_TYPE_VARIANT);
    if (!t) {
        free(slots);
        fields_free(cases, count);
        if (!ascending) {
            free(sorted_names);
            free(sorted_types);
        }
        return NULL;
    }
    t->data.variant.cases = cases;
    t->data.variant.num_cases = count;

    if (count > 0) {
        for (size_t i = 0; i < count; i++) {
            uint32_t nh = hash_string(cases[i].name);
            size_t probe = (size_t)nh & (cap - 1);
            while (slots[probe].name != NULL)
                probe = (probe + 1) & (cap - 1);
            slots[probe].name = cases[i].name;
            slots[probe].name_hash = nh;
            slots[probe].idx = i;
        }
        t->data.variant.tag_slots = slots;
        t->data.variant.tag_slots_mask = cap - 1;
    } else {
        t->data.variant.tag_slots = NULL;
        t->data.variant.tag_slots_mask = 0;
    }

    intern_put(h, t);
    if (!ascending) {
        free(sorted_names);
        free(sorted_types);
    }
    return t;
}

size_t east_variant_type_case_idx(const EastType *type, const char *tag)
{
    if (!type || type->kind != EAST_TYPE_VARIANT || !tag) return SIZE_MAX;
    const struct EastVariantCaseSlot *slots = type->data.variant.tag_slots;
    if (!slots) return SIZE_MAX;
    size_t mask = type->data.variant.tag_slots_mask;
    uint32_t nh = hash_string(tag);
    size_t probe = (size_t)nh & mask;
    // Linear probe over a slot table sized to load ≤ 0.5, so this terminates
    // in O(1) expected and always in O(capacity) worst case.
    for (size_t step = 0; step <= mask; step++) {
        const struct EastVariantCaseSlot *s = &slots[(probe + step) & mask];
        if (s->name == NULL) return SIZE_MAX;
        if (s->name_hash == nh && strcmp(s->name, tag) == 0) return s->idx;
    }
    return SIZE_MAX;
}

EastType *east_ref_type(EastType *inner)
{
    return intern_elem_type(EAST_TYPE_REF, 0x52, inner);
}
EastType *east_vector_type(EastType *elem)
{
    return intern_elem_type(EAST_TYPE_VECTOR, 0x56, elem);
}
EastType *east_matrix_type(EastType *elem)
{
    return intern_elem_type(EAST_TYPE_MATRIX, 0x4d, elem);
}

bool east_tensor_element_type_ok(EastTypeKind kind, EastType *elem)
{
    if (elem && (elem->kind == EAST_TYPE_FLOAT || elem->kind == EAST_TYPE_INTEGER ||
                 elem->kind == EAST_TYPE_BOOLEAN))
        return true;
    /* TypeScript's VectorType and MatrixType refuse it in these words, the
     * element printed as printType prints it. */
    const char *what = kind == EAST_TYPE_MATRIX ? "Matrix" : "Vector";
    char *printed = elem ? east_print_type(elem) : NULL;
    char *msg = east_strfmt("%s element type must be Float, Integer, or Boolean, got %s", what,
                            printed ? printed : "(none)");
    east_builtin_error(msg ? msg
                           : "a Vector or Matrix element type must be Float, Integer, or "
                             "Boolean");
    free(msg);
    free(printed);
    return false;
}

static EastType *function_type_impl(EastTypeKind kind, uint32_t kind_tag, EastType **inputs,
                                    size_t num_inputs, EastType *output)
{
    if (!output) return NULL;
    uint32_t h = hash_combine(kind_tag, (uint32_t)num_inputs);
    for (size_t i = 0; i < num_inputs; i++) {
        if (!inputs[i]) return NULL;
        h = hash_combine(h, (uint32_t)inputs[i]->type_id);
    }
    h = hash_combine(h, (uint32_t)output->type_id);
    VerifyFnCtx ctx = {kind, inputs, num_inputs, output};
    EastType *cached = intern_find(h, verify_fn, &ctx);
    if (cached) return cached;

    if (!intern_reserve()) return NULL;
    EastType **inp = NULL;
    if (num_inputs > 0) {
        inp = east_alloc_array(num_inputs, sizeof(EastType *));
        if (!inp) return NULL;
        for (size_t i = 0; i < num_inputs; i++)
            inp[i] = inputs[i]; /* no retain — immortal children */
    }
    EastType *t = arena_alloc_type(kind);
    if (!t) {
        free(inp);
        return NULL;
    }
    t->data.function.inputs = inp;
    t->data.function.num_inputs = num_inputs;
    t->data.function.output = output; /* no retain — immortal */
    intern_put(h, t);
    return t;
}

EastType *east_function_type(EastType **inputs, size_t num_inputs, EastType *output)
{
    return function_type_impl(EAST_TYPE_FUNCTION, 0x46, inputs, num_inputs, output);
}

EastType *east_async_function_type(EastType **inputs, size_t num_inputs, EastType *output)
{
    return function_type_impl(EAST_TYPE_ASYNC_FUNCTION, 0x61, inputs, num_inputs, output);
}

EastType *east_recursive_type_new(void)
{
    EastType *t = arena_alloc_type(EAST_TYPE_RECURSIVE);
    if (!t) return NULL;
    t->data.recursive.node = NULL;
    return t;
}

void east_recursive_type_set(EastType *rec, EastType *node)
{
    if (!rec || rec->kind != EAST_TYPE_RECURSIVE) return;
    /* NOTE: we do NOT retain node here because the inner type tree
     * contains self-references back to rec, forming a cycle. Both the
     * wrapper and the inner tree are arena-immortal, so the cycle needs
     * no cleanup — the arena reclaims everything in
     * east_type_registry_clear(). */
    rec->data.recursive.node = node;
}

/* ------------------------------------------------------------------ */
/*  Ref counting                                                       */
/* ------------------------------------------------------------------ */

void east_type_retain(EastType *t)
{
    /* Every EastType is a primitive singleton or an arena-interned immortal
     * (ref_count == -1) — see arena_alloc_type and the constructors above.
     * Retain/release stay in the calling convention so ownership reads
     * locally balanced at every use site, but both are no-ops: type lifetime
     * belongs to east_type_registry_clear() alone. */
    (void)t;
}

void east_type_release(EastType *t)
{
    /* A no-op by the same contract as east_type_retain. This used to carry a
     * refcount-zero free path even though no refcounted EastType has ever
     * existed; had it fired it would have free()d arena-interior memory,
     * orphaned the intern table's slot, and torn down shared nullary-case
     * values other values still reference (#472). The arena sweep in
     * east_type_registry_clear() is the one owner. */
    (void)t;
}

/* ------------------------------------------------------------------ */
/*  Structural equality                                                */
/* ------------------------------------------------------------------ */

/*
 * Recursive type comparison needs cycle detection.  Self-references in
 * the inner tree point back to the Recursive wrapper, creating cycles.
 * We maintain an assumption stack: when entering a Recursive pair, we
 * assume (a, b) are equal and push them.  If we re-encounter the same
 * pair via self-references, we return true (co-inductive reasoning).
 */

typedef struct {
    EastType **pairs_a;
    EastType **pairs_b;
    size_t depth;
    size_t cap_a; /* each stack's own capacity: one may grow and the other not */
    size_t cap_b;
} TypeEqualCtx;

static bool type_equal_ctx(EastType *a, EastType *b, TypeEqualCtx *ctx)
{
    if (a == b) return true;
    if (!a || !b) return false;
    if (a->kind != b->kind) return false;

    /* Check assumption stack — if we're already comparing this pair,
     * it means we've reached a cycle and the types are co-inductively equal. */
    for (size_t i = 0; i < ctx->depth; i++) {
        if (ctx->pairs_a[i] == a && ctx->pairs_b[i] == b) return true;
    }

    switch (a->kind) {
    /* Primitives: kind match is sufficient */
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
    case EAST_TYPE_BOOLEAN:
    case EAST_TYPE_INTEGER:
    case EAST_TYPE_FLOAT:
    case EAST_TYPE_STRING:
    case EAST_TYPE_DATETIME:
    case EAST_TYPE_BLOB:
        return true;

    /* Single element types */
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
        return type_equal_ctx(a->data.element, b->data.element, ctx);

    case EAST_TYPE_DICT:
        return type_equal_ctx(a->data.dict.key, b->data.dict.key, ctx) &&
               type_equal_ctx(a->data.dict.value, b->data.dict.value, ctx);

    case EAST_TYPE_STRUCT:
        if (a->data.struct_.num_fields != b->data.struct_.num_fields) return false;
        for (size_t i = 0; i < a->data.struct_.num_fields; i++) {
            if (strcmp(a->data.struct_.fields[i].name, b->data.struct_.fields[i].name) != 0)
                return false;
            if (!type_equal_ctx(a->data.struct_.fields[i].type, b->data.struct_.fields[i].type,
                                ctx))
                return false;
        }
        return true;

    case EAST_TYPE_VARIANT:
        if (a->data.variant.num_cases != b->data.variant.num_cases) return false;
        for (size_t i = 0; i < a->data.variant.num_cases; i++) {
            if (strcmp(a->data.variant.cases[i].name, b->data.variant.cases[i].name) != 0)
                return false;
            if (!type_equal_ctx(a->data.variant.cases[i].type, b->data.variant.cases[i].type, ctx))
                return false;
        }
        return true;

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        if (a->data.function.num_inputs != b->data.function.num_inputs) return false;
        for (size_t i = 0; i < a->data.function.num_inputs; i++) {
            if (!type_equal_ctx(a->data.function.inputs[i], b->data.function.inputs[i], ctx))
                return false;
        }
        return type_equal_ctx(a->data.function.output, b->data.function.output, ctx);

    case EAST_TYPE_RECURSIVE: {
        /* Push assumption that (a, b) are equal, then compare inner nodes.
         * Self-references back to a/b will hit the assumption stack check
         * above, terminating the recursion. Without room for the pair the
         * types cannot be compared, and are answered unequal. */
        size_t need = ctx->depth < 8 ? 8 : ctx->depth + 1;
        void *grown_a = ctx->pairs_a;
        void *grown_b = ctx->pairs_b;
        bool room = east_grow(&grown_a, &ctx->cap_a, need, sizeof(EastType *));
        ctx->pairs_a = grown_a;
        room = room && east_grow(&grown_b, &ctx->cap_b, need, sizeof(EastType *));
        ctx->pairs_b = grown_b;
        if (!room) return false;
        ctx->pairs_a[ctx->depth] = a;
        ctx->pairs_b[ctx->depth] = b;
        ctx->depth++;
        /* A wrapper still being read has no node yet, and equals only itself. */
        bool result = a->data.recursive.node &&
                      type_equal_ctx(a->data.recursive.node, b->data.recursive.node, ctx);
        ctx->depth--;
        return result;
    }
    }

    return false;
}

/* ------------------------------------------------------------------ */
/*  Cycle capability (GC untracking of pure-data containers)           */
/* ------------------------------------------------------------------ */

/* DFS over the type graph looking for anything that lets a VALUE of the type
 * participate in a reference cycle:
 *
 *   - a Function (owns a closure environment) or Ref anywhere, or
 *   - recursion in the type graph itself. A self-referential type admits a
 *     value cycle through plain in-place container mutation — e.g. for
 *     T = Struct{children: Array<T>}, `children.pushLast(node)` where `node`
 *     transitively holds `children` closes a cycle with no Ref or Function
 *     involved — so any back-edge answers "can cycle".
 *
 * Tri-color: `path` holds the current DFS ancestors (a hit is a back-edge —
 * can cycle); `done` holds fully explored nodes that found nothing (a hit is
 * DAG sharing — safe to skip, since anything reachable from them was already
 * scanned). Memo hits short-circuit; only the query root writes its memo (an
 * intermediate node's answer may depend on edges outside its own subtree, so
 * caching mid-walk would be wrong). `saw_unknown` poisons memoisation: a
 * NULL node (a recursive wrapper queried before east_recursive_type_set)
 * answers true but must not be cached, since the closed type may classify
 * differently. */
typedef struct {
    EastType **path;
    size_t path_len;
    size_t path_cap;
    EastType **done;
    size_t done_len;
    size_t done_cap;
    bool saw_unknown;
} CanCycleCtx;

static bool can_cycle_push(EastType ***arr, size_t *len, size_t *cap, EastType *t)
{
    void *grown = *arr;
    if (!east_grow(&grown, cap, *len < 16 ? 16 : *len + 1, sizeof(EastType *))) return false;
    *arr = grown;
    (*arr)[(*len)++] = t;
    return true;
}

static bool type_can_cycle_walk(EastType *t, CanCycleCtx *ctx)
{
    if (!t) {
        ctx->saw_unknown = true;
        return true;
    }
    {
        uint8_t memo = __atomic_load_n(&t->gc_can_cycle, __ATOMIC_RELAXED);
        if (memo) return memo == 2;
    }

    switch (t->kind) {
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
    case EAST_TYPE_REF:
        return true;
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_DICT:
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT:
    case EAST_TYPE_RECURSIVE:
        break; /* descend below */
    default:
        return false; /* primitives, Vector/Matrix (raw numeric buffers) */
    }

    for (size_t i = 0; i < ctx->path_len; i++) {
        if (ctx->path[i] == t) return true; /* back-edge: recursive type */
    }
    for (size_t i = 0; i < ctx->done_len; i++) {
        if (ctx->done[i] == t) return false; /* shared subtree, already scanned */
    }
    if (!can_cycle_push(&ctx->path, &ctx->path_len, &ctx->path_cap, t)) {
        ctx->saw_unknown = true; /* OOM — answer conservatively, don't memo */
        return true;
    }

    bool result;
    switch (t->kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
        result = type_can_cycle_walk(t->data.element, ctx);
        break;
    case EAST_TYPE_DICT:
        result = type_can_cycle_walk(t->data.dict.key, ctx) ||
                 type_can_cycle_walk(t->data.dict.value, ctx);
        break;
    case EAST_TYPE_STRUCT:
        result = false;
        for (size_t i = 0; i < t->data.struct_.num_fields; i++) {
            if (type_can_cycle_walk(t->data.struct_.fields[i].type, ctx)) {
                result = true;
                break;
            }
        }
        break;
    case EAST_TYPE_VARIANT:
        result = false;
        for (size_t i = 0; i < t->data.variant.num_cases; i++) {
            if (type_can_cycle_walk(t->data.variant.cases[i].type, ctx)) {
                result = true;
                break;
            }
        }
        break;
    case EAST_TYPE_RECURSIVE:
        result = type_can_cycle_walk(t->data.recursive.node, ctx);
        break;
    default:
        result = false; /* unreachable — filtered above */
        break;
    }

    ctx->path_len--; /* pop t */
    if (!result) {
        if (!can_cycle_push(&ctx->done, &ctx->done_len, &ctx->done_cap, t)) {
            ctx->saw_unknown = true; /* OOM — lose the pruning, stay correct */
        }
    }
    return result;
}

bool east_type_can_cycle(EastType *t)
{
    if (!t) return true; /* unknown — the caller must track conservatively */
    {
        uint8_t memo = __atomic_load_n(&t->gc_can_cycle, __ATOMIC_RELAXED);
        if (memo) return memo == 2;
    }

    CanCycleCtx ctx = {0};
    bool result = type_can_cycle_walk(t, &ctx);
    free(ctx.path);
    free(ctx.done);
    if (!ctx.saw_unknown) {
        /* Types are interned and immortal; the answer is deterministic, so a
         * concurrent duplicate store writes the same byte. Relaxed atomics
         * keep it a defined race, matching the ref_count discipline. */
        __atomic_store_n(&t->gc_can_cycle, result ? 2 : 1, __ATOMIC_RELAXED);
    }
    return result;
}

/* The walk of east_type_holds_function: `path` the DFS ancestors, whose
 * cycle is already being checked, `done` the nodes explored that hold none.
 * What it finds is not kept once `saw_unknown` is set: a wrapper without its
 * node, or no memory for the path. */
typedef struct {
    EastType **path;
    size_t path_len;
    size_t path_cap;
    EastType **done;
    size_t done_len;
    size_t done_cap;
    bool saw_unknown;
} HoldsFunctionCtx;

static bool type_holds_function_walk(EastType *t, HoldsFunctionCtx *ctx)
{
    if (!t) {
        ctx->saw_unknown = true;
        return false;
    }
    switch (t->kind) {
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        return true;
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_DICT:
    case EAST_TYPE_REF:
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT:
    case EAST_TYPE_RECURSIVE:
        break;
    default:
        return false;
    }
    for (size_t i = 0; i < ctx->path_len; i++)
        if (ctx->path[i] == t) return false;
    for (size_t i = 0; i < ctx->done_len; i++)
        if (ctx->done[i] == t) return false;
    if (!can_cycle_push(&ctx->path, &ctx->path_len, &ctx->path_cap, t)) {
        ctx->saw_unknown = true; /* no memory to look: a patch must not call two functions equal */
        return true;
    }
    bool result = false;
    switch (t->kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_REF:
        result = type_holds_function_walk(t->data.element, ctx);
        break;
    case EAST_TYPE_DICT:
        result = type_holds_function_walk(t->data.dict.key, ctx) ||
                 type_holds_function_walk(t->data.dict.value, ctx);
        break;
    case EAST_TYPE_STRUCT:
        for (size_t i = 0; !result && i < t->data.struct_.num_fields; i++)
            result = type_holds_function_walk(t->data.struct_.fields[i].type, ctx);
        break;
    case EAST_TYPE_VARIANT:
        for (size_t i = 0; !result && i < t->data.variant.num_cases; i++)
            result = type_holds_function_walk(t->data.variant.cases[i].type, ctx);
        break;
    default:
        result = type_holds_function_walk(t->data.recursive.node, ctx);
        break;
    }
    ctx->path_len--;
    if (!result) can_cycle_push(&ctx->done, &ctx->done_len, &ctx->done_cap, t);
    return result;
}

bool east_type_holds_function(EastType *t)
{
    if (!t) return false;
    uint8_t memo = __atomic_load_n(&t->holds_function, __ATOMIC_RELAXED);
    if (memo) return memo == 2;
    HoldsFunctionCtx ctx = {0};
    bool result = type_holds_function_walk(t, &ctx);
    free(ctx.path);
    free(ctx.done);
    if (!ctx.saw_unknown) /* as in east_type_can_cycle */
        __atomic_store_n(&t->holds_function, result ? 2 : 1, __ATOMIC_RELAXED);
    return result;
}

bool east_type_equal(EastType *a, EastType *b)
{
    if (a == b) return true;
    if (!a || !b) return false;
    if (a->kind != b->kind) return false;

    /* For non-recursive types, no ctx needed — but we use the ctx path
     * uniformly so that any nested Recursive types are handled correctly. */
    TypeEqualCtx ctx = {NULL, NULL, 0, 0, 0};
    bool result = type_equal_ctx(a, b, &ctx);
    free(ctx.pairs_a);
    free(ctx.pairs_b);
    return result;
}

/* ------------------------------------------------------------------ */
/*  Printing                                                           */
/* ------------------------------------------------------------------ */

/* Appends `t` printed at buf[*off], cut short at the end of the buffer. A
 * nested type is written in place, never into a buffer of its own, so a part
 * is cut only where the whole is. */
static void type_print_into(EastType *t, char *buf, size_t cap, size_t *off)
{
    if (!t) {
        east_buf_appendf(buf, cap, off, "(null)");
        return;
    }

    switch (t->kind) {
    case EAST_TYPE_NEVER:
    case EAST_TYPE_NULL:
    case EAST_TYPE_BOOLEAN:
    case EAST_TYPE_INTEGER:
    case EAST_TYPE_FLOAT:
    case EAST_TYPE_STRING:
    case EAST_TYPE_DATETIME:
    case EAST_TYPE_BLOB:
        east_buf_appendf(buf, cap, off, "%s", east_type_kind_name(t->kind));
        return;

    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
    case EAST_TYPE_REF:
        east_buf_appendf(buf, cap, off, "%s<", east_type_kind_name(t->kind));
        type_print_into(t->data.element, buf, cap, off);
        east_buf_appendf(buf, cap, off, ">");
        return;

    case EAST_TYPE_DICT:
        east_buf_appendf(buf, cap, off, "Dict<");
        type_print_into(t->data.dict.key, buf, cap, off);
        east_buf_appendf(buf, cap, off, ", ");
        type_print_into(t->data.dict.value, buf, cap, off);
        east_buf_appendf(buf, cap, off, ">");
        return;

    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT: {
        bool is_struct = t->kind == EAST_TYPE_STRUCT;
        EastTypeField *fields = is_struct ? t->data.struct_.fields : t->data.variant.cases;
        size_t n = is_struct ? t->data.struct_.num_fields : t->data.variant.num_cases;
        east_buf_appendf(buf, cap, off, "%s { ", is_struct ? "Struct" : "Variant");
        for (size_t i = 0; i < n; i++) {
            if (i > 0) east_buf_appendf(buf, cap, off, is_struct ? ", " : " | ");
            east_buf_appendf(buf, cap, off, "%s: ", fields[i].name);
            type_print_into(fields[i].type, buf, cap, off);
        }
        east_buf_appendf(buf, cap, off, " }");
        return;
    }

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        east_buf_appendf(buf, cap, off, "%s(", east_type_kind_name(t->kind));
        for (size_t i = 0; i < t->data.function.num_inputs; i++) {
            if (i > 0) east_buf_appendf(buf, cap, off, ", ");
            type_print_into(t->data.function.inputs[i], buf, cap, off);
        }
        east_buf_appendf(buf, cap, off, ") -> ");
        type_print_into(t->data.function.output, buf, cap, off);
        return;

    case EAST_TYPE_RECURSIVE:
        east_buf_appendf(buf, cap, off,
                         t->data.recursive.node ? "Recursive(...)" : "Recursive(empty)");
        return;
    }

    east_buf_appendf(buf, cap, off, "Unknown");
}

int east_type_print(EastType *t, char *buf, size_t buf_size)
{
    size_t off = 0;
    type_print_into(t, buf, buf_size, &off);
    return off > (size_t)INT_MAX ? INT_MAX : (int)off;
}

/* ------------------------------------------------------------------ */
/*  Kind name helper                                                   */
/* ------------------------------------------------------------------ */

const char *east_type_kind_name(EastTypeKind kind)
{
    switch (kind) {
    case EAST_TYPE_NEVER:
        return "Never";
    case EAST_TYPE_NULL:
        return "Null";
    case EAST_TYPE_BOOLEAN:
        return "Boolean";
    case EAST_TYPE_INTEGER:
        return "Integer";
    case EAST_TYPE_FLOAT:
        return "Float";
    case EAST_TYPE_STRING:
        return "String";
    case EAST_TYPE_DATETIME:
        return "DateTime";
    case EAST_TYPE_BLOB:
        return "Blob";
    case EAST_TYPE_ARRAY:
        return "Array";
    case EAST_TYPE_SET:
        return "Set";
    case EAST_TYPE_DICT:
        return "Dict";
    case EAST_TYPE_STRUCT:
        return "Struct";
    case EAST_TYPE_VARIANT:
        return "Variant";
    case EAST_TYPE_REF:
        return "Ref";
    case EAST_TYPE_VECTOR:
        return "Vector";
    case EAST_TYPE_MATRIX:
        return "Matrix";
    case EAST_TYPE_FUNCTION:
        return "Function";
    case EAST_TYPE_ASYNC_FUNCTION:
        return "AsyncFunction";
    case EAST_TYPE_RECURSIVE:
        return "Recursive";
    }
    return "Unknown";
}
