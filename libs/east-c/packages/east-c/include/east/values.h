#ifndef EAST_VALUES_H
#define EAST_VALUES_H

#ifdef __cplusplus
extern "C" {
#endif

#include "types.h"
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum {
    EAST_VAL_NULL,
    EAST_VAL_BOOLEAN,
    EAST_VAL_INTEGER,
    EAST_VAL_FLOAT,
    EAST_VAL_STRING,
    EAST_VAL_DATETIME,
    EAST_VAL_BLOB,
    EAST_VAL_ARRAY,
    EAST_VAL_SET,
    EAST_VAL_DICT,
    EAST_VAL_STRUCT,
    EAST_VAL_VARIANT,
    EAST_VAL_REF,
    EAST_VAL_VECTOR,
    EAST_VAL_MATRIX,
    EAST_VAL_FUNCTION,
    /* A lazy pager-backed collection (issue #505): an indexed beast2 v5 blob
     * served through the Beast2Pages reader. Size, keyed get/has and for-loop
     * iteration answer from the pager; any other operation hydrates the whole
     * value once (east_paged_hydrated) and delegates — observationally
     * equivalent to the eager collection, only lazier. Appended after
     * FUNCTION so existing kind numbering (shared with east-py through one
     * libeast-c) is unchanged. */
    EAST_VAL_PAGED,
} EastValueKind;

typedef struct EastValue EastValue;
typedef struct EastCompiledFn EastCompiledFn;
typedef struct Beast2Pages Beast2Pages;

/* tidwall/btree.c — the ordered store of a Set or Dict too large for its sorted
 * arrays. Only values.c touches the concrete type; everywhere else holds the
 * opaque pointer. */
struct btree;

/* Longest string held directly inside the node, excluding the NUL.
 *
 * Sized to fill the union's widest OTHER arm exactly, so inlining never grows
 * sizeof(EastValue) — which would skew the layout east-py's extensions share
 * through one libeast-c. That arm is `dict`: five pointers, two size_t and two
 * flags padded to one word, i.e. eight words. So the capacity is word-size
 * dependent: 47 on LP64, 23 on ILP32 (the win32 wheels cibuildwheel produces).
 * The static_assert in values.c is what holds this honest if an arm widens. */
#define EAST_STRING_INLINE_CAP (8 * sizeof(void *) - sizeof(char *) - sizeof(size_t) - 1)

/* The most elements a Set, or entries a Dict, keeps in its sorted arrays alone
 * (#1005). A B-tree allocates each leaf whole — 255 slots, 2 KB of pointers for
 * a Set and 4 KB of pairs for a Dict — so a tree holding a handful of entries
 * costs kilobytes, where the arrays grow with what they hold. Up to here a
 * lookup is the same binary search and an insert the same shift a leaf makes;
 * one more moves the elements into a tree, whose inserts stay logarithmic. */
#define EAST_SMALL_COLLECTION_MAX 256

/* The uniform frozen-mutation error message, identical across the TS, C and
 * Python runtimes (compliance-tested). */
#define EAST_FROZEN_MUTATION_MSG                                                                   \
    "cannot mutate a frozen value (task inputs are immutable) — copy first"
#define EAST_FROZEN_FUNCTION_MSG                                                                   \
    "cannot assign a variable that a frozen function captured (task inputs are immutable)"

/*
 * A value is allocated in a size class chosen by its kind, not at one uniform
 * size: `data` sits at a fixed offset, but the slot only extends as far as that
 * kind's own union arm — plus, for the kinds the cycle collector tracks, the
 * trailing GC header. An Integer therefore occupies 16 bytes, not 104.
 *
 * The corollary is a hard rule: every field AFTER `data` exists only on nodes
 * whose kind satisfies east_value_kind_has_gc(). Reading `gc_tracked` or
 * `iter_lock` on an Integer reads past the end of its slot. Reach for
 * east_value_is_tracked() instead of touching `gc_tracked` directly, and keep
 * iter_lock behind the kind checks the container builtins already do.
 *
 * The static EastValues (east_null_value, the GC list sentinels) are full
 * structs, so the tail is physically present on them and the rule costs
 * nothing — no reader consults it, since their kind is not a GC kind.
 */
struct EastValue {
    EastValueKind kind;
    int ref_count;

    union {
        bool boolean;
        int64_t integer;
        double float64;
        struct {
            /* Always valid. Points at `inline_data` when len <= the inline cap,
             * at a separate allocation otherwise — readers need not care, but
             * the release path must not free the inline case. */
            char *data;
            size_t len;
            char inline_data[EAST_STRING_INLINE_CAP + 1];
        } string;
        int64_t datetime; // epoch millis
        struct {
            uint8_t *data;
            size_t len;
        } blob;
        struct {
            EastValue **items; /* the first element; its buffer starts `head` slots before */
            size_t len;
            size_t cap; /* slots from `items` to the buffer's end */
            EastType *elem_type;
            bool frozen;   /* task-input decode: mutating builtins refuse; value-typed under Is */
            uint32_t head; /* free slots before `items`: what east_array_pop_first leaves and
                            * east_array_open_front takes, so neither moves the elements. 0 in
                            * an array neither was called on. */
        } array;
        struct {
            struct btree *tree; /* the ordered store (item = EastValue*) once the set has
                                 * outgrown `items`; NULL while it is small */
            EastValue **items;  /* while `tree` is NULL, the store itself: the elements in
                                 * order, a reference held for each, never stale. Once
                                 * there is a tree, its lazy flat cache for readers that
                                 * index in order, rebuilt by east_set_sync when `dirty`,
                                 * borrowing the tree's elements. */
            size_t len;         /* element count, maintained eagerly (always valid) */
            size_t cap;         /* capacity of `items` */
            bool dirty;         /* a tree's `items` is stale and must be resynced before use */
            bool frozen;        /* task-input decode: mutating builtins refuse */
            EastType *elem_type;
        } set;
        struct {
            struct btree *tree; /* the ordered store (item = {key, val} pair) once the dict
                                 * has outgrown its arrays; NULL while it is small */
            EastValue **keys;   /* while `tree` is NULL, the store itself: the entries in */
            EastValue **values; /* key order, a reference held for each, never stale. Once
                                 * there is a tree, its lazy parallel caches, rebuilt by
                                 * east_dict_sync when `dirty`, borrowing the tree's. */
            size_t len;         /* entry count, maintained eagerly (always valid) */
            size_t cap;         /* capacity of `keys` and of `values` */
            bool dirty;         /* a tree's caches are stale and must be resynced before use */
            bool frozen;        /* task-input decode: mutating builtins refuse */
            EastType *key_type;
            EastType *val_type;
        } dict;
        struct {
            /* NULL whenever `type` can supply the names (the common case) —
             * see east_struct_field_name. Only untyped or type-mismatched
             * instances carry their own copies. */
            char **field_names;
            EastValue **field_values;
            size_t num_fields;
            EastType *type;
        } struct_;
        struct {
            EastValue *value;
            EastType *type;
            size_t case_idx;      /* index into type->data.variant.cases[] (SIZE_MAX if unknown) */
            const char *case_tag; /* NOT owned — points into type's cases, or for an
                                   * untyped variant at a string literal */
        } variant;
        struct {
            EastValue *value;
            bool frozen; /* task-input decode: RefUpdate/RefMerge refuse */
        } ref;
        struct {
            void *data; // float64*, int64_t*, or bool*
            size_t len;
            EastType *elem_type;
            bool frozen; /* task-input decode: value-typed under Is */
        } vector;
        struct {
            void *data; // float64*, int64_t*, or bool*
            size_t rows;
            size_t cols;
            EastType *elem_type;
            bool frozen; /* task-input decode: value-typed under Is */
        } matrix;
        struct {
            EastCompiledFn *compiled;
        } function;
        struct {
            Beast2Pages *pages; /* fences + segment cache over `data` */
            uint8_t *data;      /* blob bytes — see the ownership modes below */
            size_t len;
            EastValue *hydrated; /* NULL until the first unsupported op */
            /* Ownership of `data`, exactly one of:
             *  - owns_data: east_free(data) on release (east_beast2_open_paged);
             *  - owner:     a retained value whose bytes `data` aliases (a Blob,
             *               east_beast2_open_paged_owned), released after the pager;
             *  - release:   a host callback (munmap, a Py_DECREF, ...) invoked
             *               exactly once with (release_ctx, data, len) when the
             *               value dies (east_beast2_open_paged_external);
             *  - none:      borrowed — the host keeps the bytes alive
             *               (east_beast2_open_paged_view) — or no bytes at
             *               all: a manifest's pager reads its segments
             *               itself (east_beast2_open_paged_manifest). */
            EastValue *owner;
            void (*release)(void *ctx, uint8_t *data, size_t len);
            void *release_ctx;
            bool frozen;    /* frozen open: segments decode frozen, mutation refuses */
            bool owns_data; /* east_free(data) on release; false for every other mode */
        } paged;
    } data;

    /* Cycle-collector and iteration state. Present ONLY on kinds satisfying
     * east_value_kind_has_gc() — out of bounds on every other kind. */
    struct EastValue *gc_next;
    struct EastValue *gc_prev;
    int gc_refs;     /* temporary refcount during collection */
    bool gc_tracked; /* true if in GC tracking list */
    uint8_t gc_gen;  /* GC generation: 0=young, 1=old */
    int iter_lock;   /* iteration lock count (>0 = locked, mutation forbidden) */
};

/* Kinds that can participate in a reference cycle, and so carry the trailing
 * GC header. Everything else is a leaf whose slot stops at its union arm. */
#define EAST_VAL_GC_KIND_MASK                                                                      \
    ((1u << EAST_VAL_ARRAY) | (1u << EAST_VAL_SET) | (1u << EAST_VAL_DICT) |                       \
     (1u << EAST_VAL_STRUCT) | (1u << EAST_VAL_VARIANT) | (1u << EAST_VAL_REF) |                   \
     (1u << EAST_VAL_FUNCTION) | (1u << EAST_VAL_PAGED))

static inline bool east_value_kind_has_gc(EastValueKind kind)
{
    return ((EAST_VAL_GC_KIND_MASK >> (unsigned)kind) & 1u) != 0u;
}

/* The only safe way to ask whether a value is in a GC tracking list: reading
 * v->gc_tracked directly is out of bounds on a leaf kind. */
static inline bool east_value_is_tracked(const EastValue *v)
{
    return v && east_value_kind_has_gc(v->kind) && v->gc_tracked;
}

/* Whether a container is mid-iteration, and so must not be mutated. Same rule
 * as east_value_is_tracked: iter_lock lives in the trailing header, so the kind
 * has to be established before the field is read. */
static inline bool east_value_iter_locked(const EastValue *v)
{
    return v && east_value_kind_has_gc(v->kind) && v->iter_lock > 0;
}

/* Holds a container still while it is walked, and lets go of it: the mutating
 * builtins refuse one that is held (east_value_iter_locked). Walks nest, so it
 * is held until each that held it has let go. Nothing for a leaf. */
static inline void east_value_iter_lock(EastValue *v)
{
    if (v && east_value_kind_has_gc(v->kind)) v->iter_lock++;
}
static inline void east_value_iter_unlock(EastValue *v)
{
    if (v && east_value_kind_has_gc(v->kind)) v->iter_lock--;
}

/* Whether a value was constructed by a frozen (task-input) decode. The flag
 * lives per union arm — only the kinds that can carry it answer true — and is
 * inherited by every nested allocation a frozen decode constructs. Frozen
 * values refuse the mutating builtins and compare as value types under Is. */
static inline bool east_value_frozen(const EastValue *v)
{
    if (!v) return false;
    switch (v->kind) {
    case EAST_VAL_ARRAY:
        return v->data.array.frozen;
    case EAST_VAL_SET:
        return v->data.set.frozen;
    case EAST_VAL_DICT:
        return v->data.dict.frozen;
    case EAST_VAL_REF:
        return v->data.ref.frozen;
    case EAST_VAL_VECTOR:
        return v->data.vector.frozen;
    case EAST_VAL_MATRIX:
        return v->data.matrix.frozen;
    case EAST_VAL_PAGED:
        return v->data.paged.frozen;
    default:
        return false;
    }
}

/* Brand a value as frozen at construction time (decoders only — the flag is
 * never cleared, and copies made by the builtins are fresh mutable values). */
static inline void east_value_set_frozen(EastValue *v)
{
    if (!v) return;
    switch (v->kind) {
    case EAST_VAL_ARRAY:
        v->data.array.frozen = true;
        break;
    case EAST_VAL_SET:
        v->data.set.frozen = true;
        break;
    case EAST_VAL_DICT:
        v->data.dict.frozen = true;
        break;
    case EAST_VAL_REF:
        v->data.ref.frozen = true;
        break;
    case EAST_VAL_VECTOR:
        v->data.vector.frozen = true;
        break;
    case EAST_VAL_MATRIX:
        v->data.matrix.frozen = true;
        break;
    case EAST_VAL_PAGED:
        v->data.paged.frozen = true;
        break;
    default:
        break;
    }
}

/* A node holding only this arm, rounded up to the slab's 8-byte granularity —
 * an arm that is not itself a multiple of 8 (a bare bool) must not land in
 * between size classes. */
#define EAST_VALUE_ARM_SIZE(member)                                                                \
    ((offsetof(EastValue, data) + sizeof(((EastValue *)0)->data.member) + 7u) & ~(size_t)7u)

/* The largest size class: the whole struct, rounded the same way. sizeof is not
 * itself a multiple of the granule on ILP32, where the struct comes to 60. */
#define EAST_VALUE_SIZE_MAX ((sizeof(EastValue) + 7u) & ~(size_t)7u)

/* Bytes a node of this kind occupies. Leaf kinds stop after their own union
 * arm; GC kinds take the whole struct, because the GC header sits past the
 * widest arm at a fixed offset. */
static inline size_t east_value_alloc_size(EastValueKind kind)
{
    switch (kind) {
    case EAST_VAL_NULL:
    case EAST_VAL_BOOLEAN:
    case EAST_VAL_INTEGER:
    case EAST_VAL_FLOAT:
    case EAST_VAL_DATETIME:
        return EAST_VALUE_ARM_SIZE(datetime); /* widest of the 8-byte arms */
    case EAST_VAL_STRING:
        return EAST_VALUE_ARM_SIZE(string);
    case EAST_VAL_BLOB:
        return EAST_VALUE_ARM_SIZE(blob);
    case EAST_VAL_VECTOR:
        return EAST_VALUE_ARM_SIZE(vector);
    case EAST_VAL_MATRIX:
        return EAST_VALUE_ARM_SIZE(matrix);
    default:
        return EAST_VALUE_SIZE_MAX;
    }
}

// Global null singleton
extern EAST_DATA EastValue east_null_value;

// Constructors
EastValue *east_null(void);
EastValue *east_boolean(bool val);
EastValue *east_integer(int64_t val);
EastValue *east_float(double val);
EastValue *east_string(const char *str);
EastValue *east_string_len(const char *str, size_t len);
/* The String that bytes from outside the program say — a file's, a response's —
 * as TypeScript decodes UTF-8 (TextDecoder, Buffer.toString): each maximal
 * ill-formed subsequence becomes one U+FFFD, so the String is valid UTF-8
 * whatever the bytes were. Valid UTF-8 is copied as it is after one scan. NULL
 * when memory cannot be had. */
EastValue *east_string_decode_utf8(const char *bytes, size_t len);
/* The last instant a DateTime holds, and with a minus the first, in ms from
 * 1970: what a JavaScript Date holds, so that one runtime's DateTime is every
 * runtime's. */
#define EAST_DATETIME_MAX_MS INT64_C(8640000000000000)
EastValue *east_datetime(int64_t millis);
EastValue *east_blob(const uint8_t *data, size_t len);

// Collection constructors
EastValue *east_array_new(EastType *elem_type);
EastValue *east_array_new_with_capacity(EastType *elem_type, size_t capacity);
void east_array_push(EastValue *arr, EastValue *val);
EastValue *east_array_get(EastValue *arr, size_t index);
size_t east_array_len(EastValue *arr);
/* Room for `need` elements in all, grown as a push grows it; false when the
 * size cannot be represented or memory cannot be had, the array as it was. */
bool east_array_reserve(EastValue *arr, size_t need);
/* Takes the first element out and hands it over with the reference the array
 * held; NULL when there is none. The rest stay where they are, so draining an
 * array from its front costs what it holds. */
EastValue *east_array_pop_first(EastValue *arr);
/* Puts `count` slots before the first element, each NULL for the caller to
 * fill: `len` grows by `count`, and what was element i is element i + count.
 * Adding to the front, however few at a time, costs what is added, as a push
 * does. False when memory cannot be had, the array as it was. */
bool east_array_open_front(EastValue *arr, size_t count);
/* Frees the buffer of an array whose elements have been let go of, leaving it
 * empty. Shared by the refcount release path and the GC cycle-collector. */
void east_array_free_items(EastValue *arr);

EastValue *east_set_new(EastType *elem_type);
EastValue *east_set_new_with_capacity(EastType *elem_type, size_t capacity);
void east_set_insert(EastValue *set, EastValue *val);
bool east_set_has(EastValue *set, EastValue *val);
bool east_set_delete(EastValue *set, EastValue *val);
void east_set_clear(EastValue *set);
size_t east_set_len(EastValue *set);
/* Rebuilds the `items` cache from the tree if it is stale. Call once before
 * indexing `set->data.set.items[0..len)`. No-op if already in sync. False when
 * the cache cannot be rebuilt (out of memory): the set then stays marked
 * stale, its previous cache untouched and not to be read, and the next call
 * tries again. True for anything that is no Set. */
bool east_set_sync(EastValue *set);
/* In-order visit of a set's elements straight off its store — the tree, or
 * `items` while the set is small — for the GC traversal, which must see live
 * elements even while a tree's `items` cache is stale. */
void east_set_visit(EastValue *set, void (*visit)(EastValue *elem, void *ctx), void *ctx);
/* A test of a key that is false, then true, over the keys of a Set or Dict in
 * order — "is this key at or past the bound?" — so it names one place in the
 * collection: the first key it holds for. */
typedef bool (*EastKeyTest)(EastValue *key, void *ctx);

/* A new set of `set`'s elements from the first `from` holds for up to, and not
 * including, the first `to` holds for: a key range (#1616). A NULL test leaves
 * that end open, and a `to` that already holds where `from` first does gives
 * an empty set. Never frozen, whatever `set` is; its elements are `set`'s own,
 * a reference taken for each.
 *
 * Each end is found by a search, never by a walk to it — of `items`, or of the
 * tree itself when the set has changed since `items` was last collected — so a
 * range costs log(n) tests and its own length, and leaves `set` as it found
 * it. NULL when `set` is no Set or memory cannot be had. */
EastValue *east_set_range(EastValue *set, EastKeyTest from, void *from_ctx, EastKeyTest to,
                          void *to_ctx);
/* Adds the elements at positions [lo, hi) of `from`'s order to the end of
 * `set`: how a collection is put together from runs that arrive in order — a
 * key range read a segment at a time (#1616). The run's first element must be
 * past `set`'s last; then nothing is searched for, each element landing where
 * the last one ended. The elements are `from`'s own, a reference taken for
 * each. False, with `set` holding what was added before it, when either is no
 * Set, the positions are not within `from`, the run does not start past
 * `set`'s last element, or memory cannot be had. */
bool east_set_extend_sorted(EastValue *set, EastValue *from, size_t lo, size_t hi);
/* The least and the greatest element of a set, borrowed from it; NULL for an
 * empty set, and for a value that is no Set. Read off the store as it stands:
 * the ends of `items` while the set is small, a walk down the tree's one edge
 * past that. Neither collects a tree's `items`, so asking between changes
 * costs the depth of the tree and never the set's length. */
EastValue *east_set_min(EastValue *set);
EastValue *east_set_max(EastValue *set);

/* Releases a set's elements and frees its store (and elem_type), nulling the
 * fields. Shared by the refcount release path and the GC cycle-collector. */
void east_set_release_contents(EastValue *set);

EastValue *east_dict_new(EastType *key_type, EastType *val_type);
EastValue *east_dict_new_with_capacity(EastType *key_type, EastType *val_type, size_t capacity);
void east_dict_set(EastValue *dict, EastValue *key, EastValue *val);
/* As east_dict_set, for pairs that arrive in key order — a hint, not a
 * requirement: any order gives the same dict, but a dict built from a sorted
 * sequence loads its tree in a pass, up to 10× faster than set by set. What a
 * platform function answering thousands of keyed results calls. */
void east_dict_load(EastValue *dict, EastValue *key, EastValue *val);
EastValue *east_dict_get(EastValue *dict, EastValue *key);
bool east_dict_has(EastValue *dict, EastValue *key);
/* One search for a keyed read: whether `key` is present, and its value
 * (borrowed) through *val_out when it is. The builtins that used to ask
 * `has` and then `get` paid two O(log n) searches per read. */
bool east_dict_find(EastValue *dict, EastValue *key, EastValue **val_out);
bool east_dict_delete(EastValue *dict, EastValue *key);
EastValue *east_dict_pop(EastValue *dict, EastValue *key);
void east_dict_clear(EastValue *dict);
size_t east_dict_len(EastValue *dict);
/* Rebuilds the `keys`/`values` caches from the tree if stale. Call once before
 * indexing keys[0..len)/values[0..len). No-op if already in sync. False when
 * the caches cannot be rebuilt, as east_set_sync. */
bool east_dict_sync(EastValue *dict);
/* In-order visit of a dict's key AND value straight off its store — the tree,
 * or the arrays while the dict is small — for the GC traversal, which must see
 * live entries even while a tree's caches are stale. */
void east_dict_visit(EastValue *dict, void (*visit)(EastValue *child, void *ctx), void *ctx);
/* A new dict of `dict`'s entries from the first key `from` holds for up to,
 * and not including, the first `to` holds for: a key range (#1616), found and
 * copied as east_set_range's is. Never frozen, whatever `dict` is; its keys
 * and values are `dict`'s own. NULL when `dict` is no Dict or memory cannot be
 * had. */
EastValue *east_dict_range(EastValue *dict, EastKeyTest from, void *from_ctx, EastKeyTest to,
                           void *to_ctx);
/* Adds the entries at positions [lo, hi) of `from`'s key order to the end of
 * `dict`, as east_set_extend_sorted adds a set's: the run's first key must be
 * past `dict`'s last. False, with `dict` holding what was added before it,
 * when either is no Dict, the positions are not within `from`, the run does
 * not start past `dict`'s last key, or memory cannot be had. */
bool east_dict_extend_sorted(EastValue *dict, EastValue *from, size_t lo, size_t hi);
/* The least and the greatest key of a dict, borrowed from it, read as
 * east_set_min and east_set_max read a set's; NULL for an empty dict, and for
 * a value that is no Dict. */
EastValue *east_dict_min_key(EastValue *dict);
EastValue *east_dict_max_key(EastValue *dict);

/* Releases a dict's keys+values and frees its store (and key/val types),
 * nulling the fields. Shared by the refcount release path and the GC collector. */
void east_dict_release_contents(EastValue *dict);

/* Encapsulated in-order element access. These sync the lazy cache, then return
 * the element at index `i` (0 <= i < len). Consumers outside values.c use these
 * instead of indexing data.set.items / data.dict.keys|values directly, so the
 * cache stays a private detail of the value representation.
 *
 * The cache is read only while it is in step with the store: the `dirty` flag
 * east_*_sync tests is tested here, inline, and the sync is called only when
 * it is set. When the sync cannot rebuild the cache (out of memory) these
 * return NULL rather than read it — so a loop over a large collection calls
 * east_set_sync / east_dict_sync once first and fails its operation when that
 * returns false. In step, an access costs one load and one test of the flag
 * the sync would have tested, with no call. */
static inline EastValue *east_set_at(EastValue *set, size_t i)
{
    if (set->data.set.dirty && !east_set_sync(set)) return NULL;
    return set->data.set.items[i];
}
static inline EastValue *east_dict_key_at(EastValue *dict, size_t i)
{
    if (dict->data.dict.dirty && !east_dict_sync(dict)) return NULL;
    return dict->data.dict.keys[i];
}
static inline EastValue *east_dict_val_at(EastValue *dict, size_t i)
{
    if (dict->data.dict.dirty && !east_dict_sync(dict)) return NULL;
    return dict->data.dict.values[i];
}

EastValue *east_struct_new(const char **names, EastValue **values, size_t count, EastType *type);
/* east_struct_new that takes OVER the caller's reference to each value
 * instead of retaining its own — for a decoder that has just built the
 * fields and would otherwise retain and release each one. On NULL (out of
 * memory) the values are still the caller's to release. */
EastValue *east_struct_new_owned(const char **names, EastValue **values, size_t count,
                                 EastType *type);
EastValue *east_struct_get_field(EastValue *s, const char *name);

/* Name of field `idx`. Instances whose StructType lists the same names in the
 * same order borrow them from that type, which owns them for the process
 * lifetime; only untyped or mismatched instances carry their own copies. Read
 * names through here, never through data.struct_.field_names. */
static inline const char *east_struct_field_name(const EastValue *s, size_t idx)
{
    if (!s || s->kind != EAST_VAL_STRUCT || idx >= s->data.struct_.num_fields) return NULL;
    if (s->data.struct_.field_names) return s->data.struct_.field_names[idx];
    /* Borrowed names: the constructor matched `type` as a Struct of exactly
     * these fields (east_struct_new), so it unwraps to one. */
    const EastType *t = east_type_unwrap_recursive(s->data.struct_.type);
    return t->data.struct_.fields[idx].name;
}
static inline EastValue *east_struct_get_field_idx(EastValue *s, size_t idx)
{
    return (s && s->kind == EAST_VAL_STRUCT && idx < s->data.struct_.num_fields)
               ? s->data.struct_.field_values[idx]
               : NULL;
}

/* Both constructors hand back a shared immortal value for a nullary case of an
 * interned VariantType carrying the null singleton — `none` above all, which
 * measured 22% of the cells in the table that motivated this. Retain/release
 * are no-ops on it, so ownership at the call sites is unchanged.
 *
 * Given a type, east_variant_new takes only a name that is one of its cases,
 * keeping the type's own copy of it; any other name — or a type that is no
 * Variant once unwrapped — is refused with NULL, `value` left the caller's,
 * as TypeScript refuses a case its type does not have. Without a type the
 * name is kept as given, so it must outlive the value (a literal). */
EastValue *east_variant_new(const char *case_name, EastValue *value, EastType *type);
EastValue *east_variant_new_idx(size_t case_idx, EastValue *value, EastType *type);

/* Frees the shared nullary-case values a VariantType has handed out. Called
 * from east_type_registry_clear() as the type arena is reclaimed — they borrow
 * the type's `cases[].name` and would dangle past it. */
void east_variant_type_free_shared_cases(EastType *type);

/* Get the case name. Returns "" if not set. */
static inline const char *east_variant_case_name(EastValue *v)
{
    if (v && v->kind == EAST_VAL_VARIANT && v->data.variant.case_tag)
        return v->data.variant.case_tag;
    return "";
}

EastValue *east_ref_new(EastValue *value);
EastValue *east_ref_get(EastValue *ref);
void east_ref_set(EastValue *ref, EastValue *value);

/* NULL when memory cannot be had, and when a size cannot be represented: the
 * byte size of `len` elements, a matrix's element count or byte size, or a
 * matrix dimension past INT64_MAX / 16 — refused even beside a zero one, where
 * the buffer is empty, so every dimension fits what code indexes it by. */
EastValue *east_vector_new(EastType *elem_type, size_t len);
EastValue *east_matrix_new(EastType *elem_type, size_t rows, size_t cols);
/* Constructors without the zero fill, for builtins that overwrite every
 * element before the value escapes — the redundant zeroing is a full extra
 * sweep the memory-bound elementwise builtins would pay per operation. */
EastValue *east_vector_new_uninit(EastType *elem_type, size_t len);
EastValue *east_matrix_new_uninit(EastType *elem_type, size_t rows, size_t cols);

EastValue *east_function_value(EastCompiledFn *fn);

/* Wraps an already-open pager and the blob bytes it reads as an EAST_VAL_PAGED
 * value, born with its ownership of `data` settled — exactly one of:
 * `owns_data` (east_free on release), `owner` (a value whose bytes `data`
 * aliases, retained here and released after the pager), `release` (a host
 * callback fired once with (release_ctx, data, len) when the value dies), or
 * none of them (borrowed — the host keeps the bytes alive). A manifest's pager
 * reads its segments itself and comes with no bytes: NULL data, zero length.
 * Construction seam for the east_beast2_open_paged* entries (serialization.h),
 * which validate the blob and build the pager. */
EastValue *east_paged_new(Beast2Pages *pages, uint8_t *data, size_t len, bool owns_data,
                          EastValue *owner, void (*release)(void *ctx, uint8_t *data, size_t len),
                          void *release_ctx);
/* Frees a paged value's pager, releases its bytes per their ownership mode
 * (owns_data / release callback / owner), and drops the hydrated child,
 * nulling the fields. Shared by the refcount release path and the GC
 * cycle-collector, so every death path honours the same contract. */
void east_paged_release_contents(EastValue *v);
/* What a paged value's reads have cost: its segment count, the segments
 * decoded and fences probed so far, and whether an unsupported operation
 * hydrated it whole. False for any other kind (nothing written). */
bool east_paged_stats(EastValue *v, size_t *segments, size_t *segments_decoded,
                      size_t *fences_probed, bool *hydrated);

// Ref counting
void east_value_retain(EastValue *v);
void east_value_release(EastValue *v);

// Deallocate an EastValue (pool-aware). Called by GC after destroying contents.
void east_value_dealloc(EastValue *v);

/* A walk of a Set or a Dict in order, an entry at a time, that costs what it
 * reads. A large collection changed since its caches were last collected is
 * read off its tree, each entry by a search from the one before, until the
 * walk has gone far enough for collecting them to pay (values.c). So a loop
 * left at its first entry costs one search, however often the collection is
 * changed between loops, and a whole walk costs the collection's length.
 *
 * Start one as {.of = collection} and close it with east_order_walk_end. The
 * collection is held (east_value_iter_lock) while anything that could change
 * it runs between two steps. A Dict's values may still be replaced then, and each
 * entry is read as it stands at its step. What a step hands over is borrowed
 * from the collection. */
typedef struct {
    EastValue *of;
    size_t next;     /* the position the next step reads */
    EastValue *last; /* the key before it, held, when that was read off the tree */
} EastOrderWalk;

/* The next step of a walk over a collection whose caches are stale: what
 * east_order_walk_next calls. */
bool east_order_walk_seek(EastOrderWalk *walk, EastValue **key, EastValue **val);

/* The next entry: a Dict's key and value, or a Set's element as `key`, `val`
 * NULL. `val` may be NULL when it is not wanted. False past the last. */
static inline bool east_order_walk_next(EastOrderWalk *walk, EastValue **key, EastValue **val)
{
    const EastValue *of = walk->of;
    bool dict = of->kind == EAST_VAL_DICT;
    if (dict ? of->data.dict.dirty : of->data.set.dirty)
        return east_order_walk_seek(walk, key, val);
    if (walk->next >= (dict ? of->data.dict.len : of->data.set.len)) return false;
    *key = dict ? of->data.dict.keys[walk->next] : of->data.set.items[walk->next];
    if (val) *val = dict ? of->data.dict.values[walk->next] : NULL;
    walk->next++;
    return true;
}

static inline void east_order_walk_end(EastOrderWalk *walk)
{
    east_value_release(walk->last);
    walk->last = NULL;
}

// Compiled function cleanup (defined in compiler.c)
void east_compiled_fn_free(EastCompiledFn *fn);

// Comparison
bool east_value_equal(EastValue *a, EastValue *b);
int east_value_compare(EastValue *a, EastValue *b);
// Whether a value is unchanged, as a patch asks it of a type that can hold a
// function (TypeScript's `unchangedFor`): equal, but that two functions are the
// same only where their programs are, wherever each was written, and what they
// captured is unchanged. A host's function is the same only as itself.
bool east_value_unchanged(EastValue *a, EastValue *b);

// Printing: writes `v` into `buf`, cut short to fit and always NUL-terminated
// (nothing is written when buf_size is 0), and returns the characters
// written, at most buf_size - 1. A value far larger than the buffer is not
// walked past the point the buffer fills.
int east_value_print(EastValue *v, char *buf, size_t buf_size);

// Format a double using the shortest representation that round-trips,
// matching JavaScript's Number.toString() behavior — with '.' as the decimal
// point whatever LC_NUMERIC the host process has set. Writes at most
// out_size - 1 characters and a terminator (nothing when out_size is 0), and
// returns the length of the whole text, as snprintf does: a buffer of 32 bytes
// always holds it.
int east_fmt_double(char *out, size_t out_size, double val);

// strtod that reads '.' as the decimal point whatever LC_NUMERIC the host has
// set. JSON, CSV and East text all spell it '.'; under a comma locale plain
// strtod stops at the point and hands back the integer part, silently.
double east_strtod_c(const char *text, char **end_out);

// Type helpers
const char *east_value_kind_name(EastValueKind kind);

#ifdef __cplusplus
}
#endif

#endif
