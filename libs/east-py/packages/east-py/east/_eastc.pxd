# cython: language_level=3
#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Cython declarations for east-c's public C API.

Declares struct layouts with union members so .pyx files can access
fields directly (e.g. val.data.string.data).

Declaration order matters — types are ordered so that each struct only
references types already declared above it.  PlatformRegistry is kept
opaque here because PlatformFn depends on EvalResult which depends on
EastValue; the pre_call hook field is accessed via inline C in the
platform bridge module.
"""

from libc.stddef cimport size_t
from libc.stdint cimport int32_t, int64_t, uint8_t, uint32_t, uint64_t
from libc.stdio cimport FILE


# ─── stdbool.h ────────────────────────────────────────────────
# Cython renders `bint` as C `int`. That is right for a bool passed or
# returned BY VALUE (the C compiler converts), but wrong for a `bool *`
# out-parameter: east-c writes one byte through the pointer while the caller
# reads four. Declare such parameters with `cbool`, which emits the C
# spelling `bool` and so matches the header exactly.

cdef extern from "stdbool.h":
    ctypedef bint cbool "bool"


# ─── types.h ──────────────────────────────────────────────────────────────

cdef extern from "east/types.h":

    ctypedef enum EastTypeKind:
        EAST_TYPE_NEVER
        EAST_TYPE_NULL
        EAST_TYPE_BOOLEAN
        EAST_TYPE_INTEGER
        EAST_TYPE_FLOAT
        EAST_TYPE_STRING
        EAST_TYPE_DATETIME
        EAST_TYPE_BLOB
        EAST_TYPE_ARRAY
        EAST_TYPE_SET
        EAST_TYPE_DICT
        EAST_TYPE_STRUCT
        EAST_TYPE_VARIANT
        EAST_TYPE_REF
        EAST_TYPE_VECTOR
        EAST_TYPE_MATRIX
        EAST_TYPE_FUNCTION
        EAST_TYPE_ASYNC_FUNCTION
        EAST_TYPE_RECURSIVE

    ctypedef struct EastTypeField:
        char *name
        EastType *type

    # Nested structs for the union
    ctypedef struct _EastTypeDictData:
        EastType *key
        EastType *value

    ctypedef struct _EastTypeStructData:
        EastTypeField *fields
        size_t num_fields

    ctypedef struct _EastTypeVariantData:
        EastTypeField *cases
        size_t num_cases

    ctypedef struct _EastTypeFunctionData:
        EastType **inputs
        size_t num_inputs
        EastType *output

    ctypedef struct _EastTypeRecursiveData:
        EastType *node

    ctypedef union _EastTypeData:
        # Array, Set, Ref, Vector, Matrix
        EastType *element
        # Dict
        _EastTypeDictData dict
        # Struct
        _EastTypeStructData struct_  "struct_"
        # Variant
        _EastTypeVariantData variant
        # Function, AsyncFunction
        _EastTypeFunctionData function
        # Recursive
        _EastTypeRecursiveData recursive

    ctypedef struct EastType:
        EastTypeKind kind
        int ref_count
        _EastTypeData data

    # Primitive type singletons
    EastType east_never_type
    EastType east_null_type
    EastType east_boolean_type
    EastType east_integer_type
    EastType east_float_type
    EastType east_string_type
    EastType east_datetime_type
    EastType east_blob_type

    # Constructors (return interned, arena-immortal types; retain/release are no-ops)
    EastType *east_array_type(EastType *elem)
    EastType *east_set_type(EastType *elem)
    EastType *east_dict_type(EastType *key, EastType *val)
    EastType *east_struct_type(const char **names, EastType **types, size_t count)
    EastType *east_variant_type(const char **names, EastType **types, size_t count)
    EastType *east_ref_type(EastType *inner)
    EastType *east_vector_type(EastType *elem)
    EastType *east_matrix_type(EastType *elem)
    EastType *east_function_type(EastType **inputs, size_t num_inputs, EastType *output)
    EastType *east_async_function_type(EastType **inputs, size_t num_inputs, EastType *output)

    # Recursive type
    EastType *east_recursive_type_new()
    void east_recursive_type_set(EastType *rec, EastType *node)
    EastType *east_recursive_type_intern(EastType *rec)
    # The id every runtime writes a recursive type under: a hash of its type
    # table. -1 for a type that is not a recursive wrapper with its node set.
    int64_t east_type_structural_id(EastType *type)

    # Ref counting
    void east_type_retain(EastType *t)
    void east_type_release(EastType *t)

    # Comparison
    bint east_type_equal(EastType *a, EastType *b)
    # Whether a value of the type can hold a function.
    bint east_type_holds_function(EastType *t)


# ─── ir.h ────────────────────────────────────────────────────────────────

cdef extern from "east/ir.h":

    ctypedef struct EastLocation:
        char *filename
        int64_t line
        int64_t column

    ctypedef struct IRNode:
        int ref_count
        EastType *type
        EastLocation *locations
        size_t num_locations

    void ir_node_retain(IRNode *node)
    void ir_node_release(IRNode *node)


# ─── values.h ─────────────────────────────────────────────────────────────
# PlatformRegistry and BuiltinRegistry are kept opaque — their internal
# layout is not needed here.  EastCompiledFn uses them only as pointers.

cdef extern from "east/values.h":

    ctypedef enum EastValueKind:
        EAST_VAL_NULL
        EAST_VAL_BOOLEAN
        EAST_VAL_INTEGER
        EAST_VAL_FLOAT
        EAST_VAL_STRING
        EAST_VAL_DATETIME
        EAST_VAL_BLOB
        EAST_VAL_ARRAY
        EAST_VAL_SET
        EAST_VAL_DICT
        EAST_VAL_STRUCT
        EAST_VAL_VARIANT
        EAST_VAL_REF
        EAST_VAL_VECTOR
        EAST_VAL_MATRIX
        EAST_VAL_FUNCTION
        EAST_VAL_PAGED

    ctypedef struct Environment:
        pass

    ctypedef struct BuiltinRegistry:
        pass

    ctypedef struct PlatformRegistry:
        pass

    # Forward-declared in values.h; the full API lives in serialization.h.
    ctypedef struct Beast2Pages:
        pass

    # Reference-counted (east_source_map_new/retain/release, type_of_type.h):
    # a compiled function holds one reference to the map it resolves loc_ids
    # against, released by east_compiled_fn_free.
    ctypedef struct EastSourceMap:
        EastLocation **stacks
        size_t *stack_counts
        size_t num_stacks
        int ref_count

    ctypedef struct EastCompiledFn:
        IRNode *ir
        Environment *captures
        char **param_names
        size_t num_params
        PlatformRegistry *platform
        BuiltinRegistry *builtins
        EastValue *source_ir
        EastType *fn_type
        EastSourceMap *source_map
        void *invoke_userdata

    # Nested structs for the value union
    ctypedef struct _EastValueStringData:
        # `data` points into the node itself for strings up to the inline cap
        # (that trailing buffer is not declared here — nothing reads it from
        # Python, and cdef extern binds by name rather than by layout).
        char *data
        size_t len

    ctypedef struct _EastValueBlobData:
        uint8_t *data
        size_t len

    ctypedef struct _EastValueArrayData:
        EastValue **items
        size_t len
        size_t cap
        EastType *elem_type

    ctypedef struct _EastValueSetData:
        EastValue **items
        size_t len
        size_t cap
        EastType *elem_type

    ctypedef struct _EastValueDictData:
        EastValue **keys
        EastValue **values
        size_t len
        size_t cap
        EastType *key_type
        EastType *val_type

    ctypedef struct _EastValueStructData:
        char **field_names
        EastValue **field_values
        size_t num_fields
        EastType *type

    ctypedef struct _EastValueVariantData:
        EastValue *value
        EastType *type
        size_t case_idx
        const char *case_tag

    ctypedef struct _EastValueRefData:
        EastValue *value

    ctypedef struct _EastValueVectorData:
        void *data
        size_t len
        EastType *elem_type

    ctypedef struct _EastValueMatrixData:
        void *data
        size_t rows
        size_t cols
        EastType *elem_type

    ctypedef struct _EastValueFunctionData:
        EastCompiledFn *compiled

    ctypedef struct _EastValuePagedData:
        Beast2Pages *pages
        uint8_t *data
        size_t len
        EastValue *hydrated
        # Ownership of `data` (#658): exactly one of owns_data, owner (a
        # retained value the bytes alias), release (a host callback fired
        # once when the value dies), or none (a borrowed view).
        EastValue *owner
        void (*release)(void *ctx, uint8_t *data, size_t len)
        void *release_ctx
        bint frozen
        bint owns_data

    ctypedef union _EastValueData:
        bint boolean
        int64_t integer
        double float64
        _EastValueStringData string
        int64_t datetime
        _EastValueBlobData blob
        _EastValueArrayData array
        _EastValueSetData set
        _EastValueDictData dict
        _EastValueStructData struct_  "struct_"
        _EastValueVariantData variant
        _EastValueRefData ref
        _EastValueVectorData vector
        _EastValueMatrixData matrix
        _EastValueFunctionData function
        _EastValuePagedData paged

    # The GC header trails `data`, and exists only on the container kinds — a
    # leaf value's slot stops at its union arm, so reading gc_tracked or
    # iter_lock on a scalar is out of bounds. cdef extern binds by name, not
    # offset, so this mirror only has to stay honest, not exhaustive.
    ctypedef struct EastValue:
        EastValueKind kind
        int ref_count
        _EastValueData data
        EastValue *gc_next
        EastValue *gc_prev
        int gc_refs
        bint gc_tracked
        unsigned char gc_gen
        int iter_lock

    # Global null singleton
    EastValue east_null_value

    # Constructors
    EastValue *east_null()
    EastValue *east_boolean(bint val)
    EastValue *east_integer(int64_t val)
    EastValue *east_float(double val)
    EastValue *east_string(const char *s)
    EastValue *east_string_len(const char *s, size_t length)
    EastValue *east_datetime(int64_t millis)
    EastValue *east_blob(const uint8_t *data, size_t length)

    # Collection constructors
    EastValue *east_array_new(EastType *elem_type)
    void east_array_push(EastValue *arr, EastValue *val)
    EastValue *east_array_get(EastValue *arr, size_t index)
    size_t east_array_len(EastValue *arr)

    EastValue *east_set_new(EastType *elem_type)
    void east_set_insert(EastValue *s, EastValue *val)
    bint east_set_has(EastValue *s, EastValue *val)
    bint east_set_delete(EastValue *s, EastValue *val)
    void east_set_clear(EastValue *s)
    size_t east_set_len(EastValue *s)
    # Encapsulated element access — sync the lazy cache, then return the element.
    # Use these instead of indexing data.set.items / data.dict.keys|values, which
    # are a private cache of the underlying B-tree (stale until synced).
    EastValue *east_set_at(EastValue *s, size_t i)

    EastValue *east_dict_new(EastType *key_type, EastType *val_type)
    void east_dict_set(EastValue *d, EastValue *key, EastValue *val)
    EastValue *east_dict_get(EastValue *d, EastValue *key)
    bint east_dict_has(EastValue *d, EastValue *key)
    bint east_dict_delete(EastValue *d, EastValue *key)
    EastValue *east_dict_pop(EastValue *d, EastValue *key)
    void east_dict_clear(EastValue *d)
    size_t east_dict_len(EastValue *d)
    EastValue *east_dict_key_at(EastValue *d, size_t i)
    EastValue *east_dict_val_at(EastValue *d, size_t i)

    EastValue *east_struct_new(const char **names, EastValue **values, size_t count, EastType *type)
    EastValue *east_struct_get_field(EastValue *s, const char *name)
    EastValue *east_struct_get_field_idx(EastValue *s, size_t idx)
    # field_names is NULL whenever the instance's StructType supplies the names
    # (the common case). Always read names through this.
    const char *east_struct_field_name(const EastValue *s, size_t idx)

    EastValue *east_variant_new(const char *case_name, EastValue *value, EastType *type)

    EastValue *east_ref_new(EastValue *value)
    EastValue *east_ref_get(EastValue *ref)
    void east_ref_set(EastValue *ref, EastValue *value)

    EastValue *east_vector_new(EastType *elem_type, size_t length)
    EastValue *east_matrix_new(EastType *elem_type, size_t rows, size_t cols)

    EastValue *east_function_value(EastCompiledFn *fn)

    # Ref counting
    void east_value_retain(EastValue *v)
    void east_value_release(EastValue *v)

    # Comparison
    bint east_value_equal(EastValue *a, EastValue *b)
    int east_value_compare(EastValue *a, EastValue *b)

    # Frozen (task-input) brand — per union arm; false for kinds without it.
    bint east_value_frozen(const EastValue *v)
    # Brands a value frozen as it is made — a decoder's call, and a host's for
    # a range of a file it hands out read-only (#1616); never cleared.
    void east_value_set_frozen(EastValue *v)
    # The uniform frozen-mutation message, identical across runtimes.
    const char *EAST_FROZEN_MUTATION_MSG


# ─── serialization.h ──────────────────────────────────────────────────────

cdef extern from "east/serialization.h" nogil:
    EastValue *east_beast2_decode_auto(const uint8_t *data, size_t len)
    EastType *east_beast2_extract_type(const uint8_t *data, size_t len)

cdef extern from "east/serialization.h":

    ctypedef struct ByteBuffer:
        uint8_t *data
        size_t len
        size_t cap

    ByteBuffer *byte_buffer_new(size_t initial_cap)
    void byte_buffer_free(ByteBuffer *buf)

    # BEAST2 binary serialization (headerless, type-driven)
    ByteBuffer *east_beast2_encode(EastValue *value, EastType *type)
    EastValue *east_beast2_decode(const uint8_t *data, size_t length, EastType *type)

    # BEAST2 with header (magic bytes + type schema + value). *_full writes the
    # current default container (v5 since #416); *_v4 pins the legacy one.
    ByteBuffer *east_beast2_encode_full(EastValue *value, EastType *type)
    ByteBuffer *east_beast2_encode_v4(EastValue *value, EastType *type)
    EastValue *east_beast2_decode_full(const uint8_t *data, size_t length, EastType *type)
    # Frozen (task-input) decode: every constructed container/Ref/Vector/Matrix
    # carries the frozen flag from construction — mutating builtins refuse and
    # frozen collections compare as value types under Is (#539).
    EastValue *east_beast2_decode_full_frozen(const uint8_t *data, size_t length, EastType *type)
    # BEAST2 IR decode+convert in one shot (keeps type table alive for O(1) resolution)
    IRNode *east_beast2_decode_ir(const uint8_t *data, size_t length, EastValue **ir_value_out,
                                  EastSourceMap **source_map_out)

    # BEAST2 v5 — segment-terminated record stream (issue #416)
    ByteBuffer *east_beast2_encode_v5(EastValue *value, EastType *type, int32_t codec_id,
                                      bint with_index)
    # One collection value as a segmented, indexed blob, cut by the
    # content-defined rule — the canonical bytes for the value.
    ByteBuffer *east_beast2_encode_paged(EastValue *value, EastType *type, int32_t codec_id)

    ctypedef struct Beast2StreamWriter:
        pass
    Beast2StreamWriter *east_beast2_writer_new(EastType *type, int32_t codec_id,
                                               bint self_contained, bint with_index)
    bint east_beast2_writer_write(Beast2StreamWriter *w, EastValue *batch)
    ByteBuffer *east_beast2_writer_take(Beast2StreamWriter *w)
    bint east_beast2_writer_finish(Beast2StreamWriter *w)
    void east_beast2_writer_free(Beast2StreamWriter *w)
    void east_beast2_writer_set_parallel(Beast2StreamWriter *w, bint parallel)

    # The canonical writer of a collection blob: elements in, in canonical
    # order, and segments out wherever the content-defined rule places them.
    ctypedef struct Beast2ElementWriter:
        pass
    Beast2ElementWriter *east_beast2_element_writer_new(EastType *type, int32_t codec_id)
    void east_beast2_element_writer_set_parallel(Beast2ElementWriter *w, bint parallel)
    bint east_beast2_element_writer_add(Beast2ElementWriter *w, EastValue *element)
    bint east_beast2_element_writer_add_pair(Beast2ElementWriter *w, EastValue *key,
                                             EastValue *value)
    ByteBuffer *east_beast2_element_writer_take(Beast2ElementWriter *w)
    bint east_beast2_element_writer_finish(Beast2ElementWriter *w)
    size_t east_beast2_element_writer_segments(const Beast2ElementWriter *w)
    void east_beast2_element_writer_free(Beast2ElementWriter *w)

    # Sorted runs: a Set's or Dict's elements in any order in, sorted
    # canonical runs out, each run's bytes handed to the sink's callbacks —
    # which return C `bool`, hence `cbool`.
    int EAST_BEAST2_RUN_MAX_COUNT
    size_t EAST_BEAST2_RUN_MAX_BYTES
    ctypedef struct Beast2RunSink:
        void *ctx
        cbool (*open)(void *ctx, size_t run) noexcept
        cbool (*write)(void *ctx, const uint8_t *data, size_t length) noexcept
        cbool (*close)(void *ctx) noexcept
    ctypedef struct Beast2RunSorter:
        pass
    Beast2RunSorter *east_beast2_run_sorter_new(EastType *type, int32_t codec_id,
                                                const Beast2RunSink *sink,
                                                EastCompiledFn *merge_fn, bint union_mode)
    void east_beast2_run_sorter_set_parallel(Beast2RunSorter *s, bint parallel)
    bint east_beast2_run_sorter_add(Beast2RunSorter *s, EastValue *element)
    bint east_beast2_run_sorter_add_pair(Beast2RunSorter *s, EastValue *key, EastValue *value)
    bint east_beast2_run_sorter_finish(Beast2RunSorter *s)
    size_t east_beast2_run_sorter_runs(const Beast2RunSorter *s)
    void east_beast2_run_sorter_free(Beast2RunSorter *s)

    # The content-defined cut rule (beast2/v5/boundary.c). Bound here rather
    # than reimplemented, so this runtime, east-c and TypeScript cut one value
    # at the same elements — the property the segment-object layout rests on.
    uint64_t east_beast2_fnv1a64(const uint8_t *bytes, size_t length)
    uint32_t east_beast2_segment_boundary_hash(const uint8_t *bytes, size_t length)
    bint east_beast2_segment_is_boundary(uint32_t hash, size_t count, size_t nbytes)
    bint east_beast2_starts_segment_after(size_t count, size_t nbytes, const uint8_t *hash_input,
                                          size_t length)
    ByteBuffer *east_beast2_encode_fence(EastValue *value, EastType *type)
    size_t east_beast2_segment_starts(EastValue *collection, EastType *type, size_t *out,
                                      size_t out_cap)

    ctypedef struct Beast2SegmentReader:
        pass
    Beast2SegmentReader *east_beast2_reader_new(const uint8_t *data, size_t length,
                                                EastType *type)
    EastValue *east_beast2_reader_next(Beast2SegmentReader *r)
    bint east_beast2_reader_done(Beast2SegmentReader *r)
    bint east_beast2_reader_counts(Beast2SegmentReader *r, size_t *segment_count,
                                   size_t *element_count)
    void east_beast2_reader_free(Beast2SegmentReader *r)

    # v5 paging reader — random access over an indexed, self-contained blob
    # (Beast2Pages itself is declared in the values.h block above — the paged
    # value union arm references it.)
    Beast2Pages *east_beast2_pages_new(const uint8_t *data, size_t length, EastType *type)
    size_t east_beast2_pages_segment_count(Beast2Pages *p)
    size_t east_beast2_pages_element_count(Beast2Pages *p)
    bint east_beast2_pages_self_contained(Beast2Pages *p)
    const size_t *east_beast2_pages_counts(Beast2Pages *p, size_t *n_out)
    EastValue *east_beast2_pages_segment(Beast2Pages *p, size_t i)
    EastValue *east_beast2_pages_element(Beast2Pages *p, size_t row)
    EastValue *east_beast2_pages_fence(Beast2Pages *p, size_t i)
    int east_beast2_pages_get_key(Beast2Pages *p, EastValue *key, EastValue **value_out)
    EastValue *east_beast2_pages_get_keys(Beast2Pages *p, EastValue *keys,
                                          EastValue **missing_out)
    bint east_beast2_pages_find_sorted(Beast2Pages *p, EastValue *target, bint last,
                                       size_t *index_out)
    EastValue *east_beast2_pages_segment_disjoint(Beast2Pages *p, size_t i)
    void east_beast2_pages_free(Beast2Pages *p)

    # v5 column projection (issue #599): a validated wire-type → subset-type
    # decode plan. Projected segment decodes bypass the pager's shared cache;
    # an open-time projection (set_projection) reshapes every pager read and
    # keeps the cache consistent for the pager's lifetime.
    ctypedef struct Beast2Projection:
        pass
    Beast2Projection *east_beast2_projection_new(EastType *wire, EastType *proj)
    void east_beast2_projection_free(Beast2Projection *pr)
    EastType *east_beast2_projection_wire_type(Beast2Projection *pr)
    EastType *east_beast2_projection_root_type(Beast2Projection *pr)
    bint east_beast2_projection_is_identity(Beast2Projection *pr)
    EastValue *east_beast2_pages_segment_projected(Beast2Pages *p, size_t i,
                                                   const Beast2Projection *pr)
    EastValue *east_beast2_pages_segment_disjoint_projected(Beast2Pages *p, size_t i,
                                                            const Beast2Projection *pr)
    void east_beast2_pages_set_projection(Beast2Pages *p, const Beast2Projection *pr)
    void east_beast2_reader_set_projection(Beast2SegmentReader *r, const Beast2Projection *pr)
    # Thread-local counters for the compiled-body paged-loop seam (task
    # inputs): segments decoded projected vs whole, read by eager_stats().
    void east_beast2_paged_loop_stats(size_t *projected, size_t *whole)

    # Lazy pager-backed collection value (issue #505). open_paged takes
    # ownership of `data` (free()-compatible) ON SUCCESS only; hydrated
    # returns a BORROWED value kept alive by the wrapper (NULL on decode
    # failure, message via east_builtin_get_error).
    EastValue *east_beast2_open_paged(uint8_t *data, size_t length, EastType *type)
    # Frozen lazy open (#539): the paged value and every pager-served segment
    # decode frozen; the shape gate collapses to Ref/function exclusions.
    EastValue *east_beast2_open_paged_frozen(uint8_t *data, size_t length, EastType *type)
    # Borrowed-bytes lazy open (#560): the caller keeps the bytes (an mmap)
    # alive and unchanged for the value's lifetime; never takes ownership.
    EastValue *east_beast2_open_paged_view(const uint8_t *data, size_t length, EastType *type,
                                           bint frozen)
    # Owned-bytes lazy open (#658): the paged value retains `owner` (the value
    # whose bytes `data` aliases) for its lifetime; NULL leaves it unretained.
    EastValue *east_beast2_open_paged_owned(EastValue *owner, const uint8_t *data, size_t length,
                                            EastType *type, bint frozen)
    # Host-released lazy open (#658): `release(ctx, data, len)` fires exactly
    # once when the value dies; never on a NULL return.
    EastValue *east_beast2_open_paged_external(uint8_t *data, size_t length, EastType *type,
                                               bint frozen,
                                               void (*release)(void *ctx, uint8_t *data, size_t len),
                                               void *ctx)
    # The budget of a pager's decoded-segment cache (#560, #1129), in decoded
    # weight; the EAST_PAGED_CACHE_BYTES environment variable sets it at open.
    void east_beast2_pages_set_cache_budget(Beast2Pages *p, size_t bytes)
    # What the cache has done, in decoded weight (#1129): for tests.
    ctypedef struct Beast2PagesCacheStats:
        size_t hits
        size_t evictions
        size_t dropped_behind
        size_t segments
        size_t weight
        size_t peak_weight
        size_t budget
    void east_beast2_pages_cache_stats(Beast2Pages *p, Beast2PagesCacheStats *out)
    # What a pager's reads have cost: every segment decode, and every fence
    # probed. A view's are counted on the pager it reads through.
    void east_beast2_pages_stats(Beast2Pages *p, size_t *segments_decoded, size_t *fences_probed)
    EastValue *east_paged_hydrated(EastValue *v)
    bint east_paged_stats(EastValue *v, size_t *segments, size_t *segments_decoded,
                          size_t *fences_probed, cbool *hydrated)
    # The resident memory, in KB, the whole decode of a hydrated paged value
    # added; -1 when the value is not one that has been hydrated. `long` is 32
    # bits on Windows: widen before scaling to bytes.
    long east_paged_hydrated_kb(EastValue *v)
    # Names a paged value for the profiler, whose entry for its segment
    # decodes takes the name: a runner names its inputs "input N".
    void east_paged_set_label(EastValue *v, const char *label)
    EastType *east_beast2_pages_type(Beast2Pages *p)
    # A key range of a paged collection (#1616). A range of a lazily opened
    # Set or Dict is a view: a paged value that reads through its source's
    # pager, its ends placed at the first read that needs them. `prepare`
    # places them — the count entries above answer nothing for a view whose
    # ends cannot be placed, so a caller that reads them asks here first; it
    # is true at once for a pager that is no view. `pages_range` is the rows
    # [lo, hi) between two bounds in the pager's own row numbering. A bound is
    # a leading part of the key, its value and its type; `past` makes the end
    # the first key past it, as a prefix's upper end is; NULL leaves it open.
    EastValue *east_beast2_open_paged_range(EastValue *source, EastValue *from_,
                                            EastType *from_type, bint from_past,
                                            EastValue *to, EastType *to_type, bint to_past)
    bint east_beast2_pages_prepare(Beast2Pages *p)
    bint east_beast2_pages_range(Beast2Pages *p, EastValue *from_, EastType *from_type,
                                 bint from_past, EastValue *to, EastType *to_type,
                                 bint to_past, size_t *lo_out, size_t *hi_out)
    # The rows between two bounds as one collection, frozen at every depth,
    # read as a view reads them — what a host that keeps no lazily opened
    # value reads a range by. `p` reads its own bytes.
    EastValue *east_beast2_pages_range_rows(Beast2Pages *p, EastValue *from_,
                                            EastType *from_type, bint from_past,
                                            EastValue *to, EastType *to_type, bint to_past)
    # The least key of a Set or Dict root, or the greatest: 1 with the key,
    # the caller's, 0 for none, -1 for an error posted.
    int east_beast2_pages_end_key(Beast2Pages *p, bint greatest, EastValue **key_out)

    # Segment manifests: a collection held as standalone segment blobs and a
    # manifest naming them, a manifest directory being the manifest's file
    # and `<file>.segments/<sha256>.beast2` for every object it names.
    EastType *east_beast2_manifest_type()
    int east_beast2_read_manifest(const uint8_t *data, size_t length, EastValue **manifest_out)
    EastValue *east_beast2_open_manifest_dir(const char *path, EastValue *manifest,
                                             EastType *type, bint frozen)
    EastValue *east_beast2_decode_manifest_dir(const char *path, EastValue *manifest,
                                               EastType *type, bint frozen)
    # Segments on demand: while this environment variable holds "1" — set by
    # a runner's exec when its unit's `fetch` says so — a read of an absent
    # segment file asks the host for it and waits.
    const char *EAST_BEAST2_FETCH_SEGMENTS_ENV
    ctypedef struct Beast2ManifestWriter:
        pass
    Beast2ManifestWriter *east_beast2_manifest_writer_new_dir(EastType *type, int32_t codec_id,
                                                              const char *path)
    bint east_beast2_manifest_writer_add(Beast2ManifestWriter *w, EastValue *element)
    bint east_beast2_manifest_writer_add_pair(Beast2ManifestWriter *w, EastValue *key,
                                              EastValue *value)
    bint east_beast2_manifest_writer_finish(Beast2ManifestWriter *w)
    size_t east_beast2_manifest_writer_segments(const Beast2ManifestWriter *w)
    void east_beast2_manifest_writer_free(Beast2ManifestWriter *w)

    # v5 splice extents — byte geometry for merging blobs (issue #484)
    ctypedef struct Beast2SpliceExtents:
        size_t prefix_end
        size_t segments_end
        size_t index_offset
        size_t *offsets
        size_t *counts
        size_t segment_count
        bint self_contained
        bint source_map_empty
    Beast2SpliceExtents *east_beast2_splice_extents(const uint8_t *data, size_t length)
    void east_beast2_splice_extents_free(Beast2SpliceExtents *e)
    ByteBuffer *east_beast2_splice_tail(const size_t *offsets, const size_t *counts, size_t n,
                                        size_t stream_end)

    # JSON serialization
    char *east_json_encode(EastValue *value, EastType *type)
    EastValue *east_json_decode(const char *json, EastType *type)
    EastValue *east_json_decode_with_error(const char *json, EastType *type, char **error_out)
    EastValue *east_json_decode_bytes(const uint8_t *data, size_t len, EastType *type, char **error_out)
    # JSON IR wrapper decode (mirrors east_beast2_decode_ir for JSON)
    IRNode *east_json_decode_ir(const char *json, EastValue **ir_value_out, EastSourceMap **source_map_out)

    # Strict streaming JSON reader. The reader BORROWS `data` for its whole
    # life, so whatever owns those bytes must outlive it.
    ctypedef struct EastJsonReader:
        pass
    EastJsonReader *east_json_reader_open(const char *data, size_t len, const char *pointer,
                                          cbool enter, char **error_out)
    EastJsonReader *east_json_reader_open_ex(const char *data, size_t len, const char *pointer,
                                             cbool enter, char **pointer_out, char **error_out)
    cbool east_json_reader_more(EastJsonReader *r, char **error_out)
    EastValue *east_json_reader_next(EastJsonReader *r, EastType *type, char **error_out)
    EastValue *east_json_reader_read(EastJsonReader *r, EastType *type, char **error_out)
    cbool east_json_reader_expect_end(EastJsonReader *r, char **error_out)
    const char *east_json_reader_error_pointer(const EastJsonReader *r)
    void east_json_reader_free(EastJsonReader *r)

    # JSON Schema emission (single implementation shared across C and Python)
    const char *east_json_integer_pattern()
    char *east_json_schema_for(EastType *type, const char *draft, char **error_out)

    # CSV serialization
    char *east_csv_encode(EastValue *array, EastType *type, EastValue *config)
    char *east_csv_encode_len_with_error(EastValue *array, EastType *type, EastValue *config,
                                         size_t *len_out, char **error_out)
    EastValue *east_csv_decode(const char *csv, EastType *type, EastValue *config)
    EastValue *east_csv_decode_with_error(const char *csv, EastType *type,
                                           EastValue *config, char **error_out)
    EastValue *east_csv_decode_len_with_error(const char *csv, size_t len, EastType *type,
                                               EastValue *config, char **error_out)

    # Streaming CSV reader. Borrows `data` until east_csv_reader_free.
    ctypedef struct EastCsvReader:
        pass
    EastCsvReader *east_csv_reader_open(const char *data, size_t len, EastType *row_type,
                                        EastValue *config, char **error_out)
    cbool east_csv_reader_more(EastCsvReader *r)
    EastValue *east_csv_reader_next(EastCsvReader *r, char **error_out)
    EastType *east_csv_reader_row_type(const EastCsvReader *r)
    void east_csv_reader_free(EastCsvReader *r)

    # East text format. A string's NUL is written as itself, so text that may
    # hold one is read and written at its length, through the _len forms.
    char *east_print_value(EastValue *value, EastType *type)
    char *east_print_value_len(EastValue *value, EastType *type, size_t *len_out)
    EastValue *east_parse_value(const char *text, EastType *type)
    EastValue *east_parse_value_len(const char *text, size_t length, EastType *type,
                                    char **error_out)
    char *east_print_type(EastType *type)
    EastType *east_parse_type(const char *text)


# ─── env.h ───────────────────────────────────────────────────────────────

cdef extern from "east/env.h":
    Environment *env_new(Environment *parent)
    void env_set(Environment *env, const char *name, EastValue *value)
    EastValue *env_get(Environment *env, const char *name)


# ─── builtins.h ──────────────────────────────────────────────────────────

cdef extern from "east/builtins.h":
    ctypedef EastValue *(*BuiltinImpl)(EastValue **args, size_t num_args)
    BuiltinRegistry *builtin_registry_new()
    void east_register_all_builtins(BuiltinRegistry *reg)
    void builtin_registry_free(BuiltinRegistry *reg)
    BuiltinImpl builtin_registry_get(BuiltinRegistry *reg, const char *name, EastType **type_params, size_t num_tp)
    void east_builtin_error(const char *msg)
    char *east_builtin_get_error()
    bint east_builtin_serves_paged(const char *name)
    # Runs a builtin's implementation: NULL, with "out of memory" posted, when
    # memory was refused it or what made its arguments.
    EastValue *east_builtin_invoke(BuiltinImpl impl, EastValue **args, size_t num_args)


# ─── arena.h ─────────────────────────────────────────────────────────────

cdef extern from "east/arena.h":
    # Whether memory was refused since this was last asked: what adds to a
    # collection returns nothing, and leaves out what it could not hold.
    cbool east_memory_take_refusal()


# ─── eval_result.h ───────────────────────────────────────────────────────

cdef extern from "east/eval_result.h":
    ctypedef enum EvalStatus:
        EVAL_OK
        EVAL_RETURN
        EVAL_BREAK
        EVAL_CONTINUE
        EVAL_ERROR

    ctypedef struct EvalResult:
        EvalStatus status
        EastValue *value
        char *label
        char *error_message
        EastLocation *locations
        size_t num_locations

    EvalResult eval_ok(EastValue *value)
    EvalResult eval_error(const char *msg)
    void eval_result_free(EvalResult *result)
    # An error's message is C text, a NUL inside one written as C0 80: made of
    # a text's bytes here (free with free()), read by _eastc_bridge's
    # message_text and take_message.
    char *east_error_message(const char *text, size_t len)


# ─── platform.h ──────────────────────────────────────────────────────────
# PlatformRegistry struct is declared opaque above (in values.h block).
# The pre_call hook field is accessed via inline C in _platform_bridge.pyx.

cdef extern from "east/platform.h":

    ctypedef EvalResult (*PlatformFn)(EastValue **args, size_t num_args, EastType **input_types, size_t num_input_types, EastType *output_type)
    ctypedef PlatformFn (*GenericPlatformFactory)(EastType **type_params, size_t num_type_params)

    PlatformRegistry *platform_registry_new()
    void platform_registry_add(PlatformRegistry *reg, const char *name, PlatformFn fn, bint is_async)
    void platform_registry_add_typed(PlatformRegistry *reg, const char *name, PlatformFn fn, bint is_async, EastType **input_types, size_t num_input_types, EastType *output_type)
    void platform_registry_add_generic(PlatformRegistry *reg, const char *name, GenericPlatformFactory factory, bint is_async)
    PlatformFn platform_registry_get(PlatformRegistry *reg, const char *name, EastType **type_params, size_t num_tp)
    void platform_registry_set_serves_paged(PlatformRegistry *reg, const char *name, bint serves_paged)
    bint platform_registry_serves_paged(PlatformRegistry *reg, const char *name)
    void platform_registry_free(PlatformRegistry *reg)
    void platform_registry_retain(PlatformRegistry *reg)
    void platform_registry_release(PlatformRegistry *reg)


# ─── compiler.h ──────────────────────────────────────────────────────────

cdef extern from "east/compiler.h":
    ctypedef EvalResult (*EastInvokeFn)(EastCompiledFn *self, EastValue **args, size_t n_args)
    EastValue *east_foreign_function(EastInvokeFn invoke, void *userdata, void (*invoke_release)(void *userdata), EastType *fn_type)
    EastCompiledFn *east_compile(IRNode *ir, PlatformRegistry *platform, BuiltinRegistry *builtins)
    EastCompiledFn *east_compile_checked(IRNode *ir, PlatformRegistry *platform, BuiltinRegistry *builtins, char **error_out)
    EvalResult east_call(EastCompiledFn *fn, EastValue **args, size_t num_args)
    void east_compiled_fn_free(EastCompiledFn *fn)
    PlatformRegistry *east_current_platform()
    BuiltinRegistry *east_current_builtins()
    void east_set_thread_context(PlatformRegistry *p, BuiltinRegistry *b)
    void east_get_thread_context(PlatformRegistry **out_p, BuiltinRegistry **out_b)
    void east_set_source_map(const EastSourceMap *sm)
    const EastSourceMap *east_get_source_map()
    # The per-function profiler, thread-local: a runner arms it for its work
    # (--profile, EAST_PROFILE) and prints its report after.
    void east_profile_enable(bint on)
    bint east_profile_enabled()
    bint east_profile_start(bint on)
    void east_profile_finish(FILE *out)
    # What a python platform function spent on the bridge (#1357): the
    # conversions either way and the element crossings its body made, added
    # to its entry; the profiler's own clock, to time them with.
    void east_profile_platform_note(const char *name, uint64_t convert_in_ns,
                                    uint64_t convert_out_ns, uint64_t crossings)
    uint64_t east_profile_now_ns()


# ─── east.h ──────────────────────────────────────────────────────────────

cdef extern from "east/east.h":
    # Exit with the parent (#770): a detached C thread blocks reading stdin
    # and _exit(1)s at end of file or an error — started by a runner whose
    # command line carries --exit-with-parent.
    void east_exit_with_parent()


# ─── merge.h ─────────────────────────────────────────────────────────────
# The blob merge behind a merge unit (#770), shared with the east-c CLI: k
# sorted Set/Dict blobs of one type in, one canonical blob out, in one pass or,
# past EAST_BEAST2_RUN_MERGE_FAN_IN of them, in rounds kept in `runs_dir`.
# Struct fields declared `bint` are C `bool` in the header; they are
# assigned and read by value, which the C compiler converts. `input_paths` is
# `const char *const *` in the header; the C compiler accepts the
# `const char **` this declaration assigns.

cdef extern from "east/merge.h":
    ctypedef struct EastMergeConfig:
        const char **input_paths
        size_t num_inputs
        const char *output_path
        bint output_manifest
        EastCompiledFn *merge_fn
        bint union_mode
        const char *range_path
        const char *runs_dir
        bint own_inputs

    ctypedef struct EastMergeStats:
        size_t inputs
        size_t entries
        size_t folds

    bint east_merge_blobs(const EastMergeConfig *cfg, EastMergeStats *stats_out)
    # The source map a merge part's header holds — what a merge writes an
    # output holding functions under. One reference, the caller's; NULL for
    # none.
    EastSourceMap *east_merge_part_source_map(const char *path)


# ─── unit.h ──────────────────────────────────────────────────────────────
# The runner protocol, shared with the east-c CLI: the unit `exec` executes,
# the result it reports, and the sink a running program's output goes
# through. Struct fields declared `bint` are C `bool` in the header; they are
# assigned and read by value, which the C compiler converts.

cdef extern from "east/unit.h":
    ctypedef enum EastUnitOutputKind:
        EAST_UNIT_VALUE
        EAST_UNIT_ARRAY
        EAST_UNIT_SET
        EAST_UNIT_DICT
        EAST_UNIT_FOLD

    # `changes` marks a dict whose entries are no table's rows, and may be of
    # any length.
    ctypedef struct EastUnitOutput:
        EastUnitOutputKind kind
        bint changes
        char *path
        char *merge
        char *zero
        char *combine

    # One job of a patch: the base's manifest; the ops, a file's or — `ops`
    # NULL — the changes of the delta's arm, of one `source` (NULL for every
    # one) or summed over them; the fold's IR file (NULL for none); and where
    # the patched collection's manifest goes.
    ctypedef struct EastUnitPatchJob:
        char *base
        char *ops
        char *delta
        char *arm
        char *source
        bint sum
        char *fold
        char *output

    ctypedef enum EastUnitStepKind:
        EAST_UNIT_RUN
        EAST_UNIT_MERGE
        EAST_UNIT_INTAKE
        EAST_UNIT_PATCH

    ctypedef struct EastUnitStep:
        EastUnitStepKind kind
        EastUnitPatchJob *jobs
        size_t num_jobs
        char *program
        char **inputs
        size_t num_inputs
        # A run's `decode`: every input decoded whole before the program runs,
        # rather than each collection opened lazily.
        bint whole
        char *range
        char *type
        bint has_segments
        int64_t segments_from
        int64_t segments_to
        EastUnitOutput output

    ctypedef struct EastUnit:
        EastUnitStep *steps
        size_t num_steps
        char **platforms
        size_t num_platforms
        int64_t threads
        bint fetch
        char *result

    EastUnit *east_unit_read(const char *path)
    void east_unit_free(EastUnit *unit)
    # Why no step of a unit can be begun, or NULL.
    const char *east_unit_refusal(const EastUnit *unit)

    ctypedef struct EastUnitLocation:
        const char *filename
        int64_t line
        int64_t column

    ctypedef enum EastUnitOutcome:
        EAST_UNIT_OK
        EAST_UNIT_FAILED
        EAST_UNIT_CONFLICT
        EAST_UNIT_REFUSED

    ctypedef struct EastUnitStepResult:
        double load_ms
        double compile_ms
        double execute_ms
        double output_ms
        const size_t *unchanged
        size_t num_unchanged

    ctypedef struct EastUnitResult:
        EastUnitOutcome outcome
        # A conflict's: its job, by its place in its step's jobs.
        int64_t job
        # A refusal's: the delta's case that says why.
        const char *refusal
        const char *message
        const EastUnitLocation *locations
        size_t num_locations
        uint64_t peak_bytes
        const EastUnitStepResult *steps
        size_t num_steps

    bint east_unit_write_result(const char *path, const EastUnitResult *result)
    # A collection holding functions is written under `source_map` (the
    # program's; NULL for none), so its closures keep their lines.
    bint east_unit_write_value(const char *path, EastValue *value, EastType *type,
                               EastSourceMap *source_map)

    ctypedef struct EastUnitSink:
        pass

    EastUnitSink *east_unit_sink_new(const EastUnitOutput *output, EastType *type,
                                     EastCompiledFn *merge_fn, EastCompiledFn *combine_fn,
                                     EastValue *zero, EastSourceMap *source_map)
    EastValue *east_unit_sink_function(EastUnitSink *sink, EastType *fn_type)
    bint east_unit_sink_finish(EastUnitSink *sink, EastValue *result)
    void east_unit_sink_free(EastUnitSink *sink)

    bint east_unit_merge_parts(const EastUnitStep *step, EastCompiledFn *merge_fn)

    # What an intake came to (serialization.h, which unit.h includes).
    ctypedef struct EastBeast2IntakeStats:
        size_t rows
        size_t segments
        size_t rewritten

    bint east_unit_intake(const EastUnitStep *step, EastBeast2IntakeStats *stats)

    # A patch's jobs done, one after another, by the library itself — their
    # deltas read, and their folds loaded and compiled there, since a patch
    # calls no platform function. `outcome` is always filled, and owns what it
    # points at until east_unit_patch_outcome_free.
    ctypedef struct EastUnitPatchOutcome:
        EastUnitOutcome outcome
        int64_t job
        char *refusal
        char *message
        EastUnitLocation *locations
        size_t num_locations
        size_t *unchanged
        size_t num_unchanged
        double load_ms
        double compile_ms
        double execute_ms
        double output_ms

    void east_unit_patch(const EastUnitStep *step, EastUnitPatchOutcome *outcome)
    void east_unit_patch_outcome_free(EastUnitPatchOutcome *outcome)


# ─── compat.h ────────────────────────────────────────────────────────────

cdef extern from "east/compat.h":
    # Caps every pool the library starts at a runner's thread grant; one
    # thread starts none, 0 lifts the cap.
    void east_set_thread_limit(int threads)
    # This process's peak resident memory in KB, as the east-c CLI measures
    # its own. `long` is 32 bits on Windows: widen before scaling to bytes.
    long east_peak_rss_kb()
    # This process's resident memory now, in KB: what a whole decode added is
    # the difference across it. Widen before scaling, as above.
    long east_resident_kb()


# ─── type_of_type.h ─────────────────────────────────────────────────────

cdef extern from "east/ir_normalize.h":
    EastValue *east_ir_normalize(EastValue *ir)
    char *east_value_diff_path(EastValue *a, EastValue *b)


cdef extern from "east/type_of_type.h":
    # Type descriptors (initialized by east_type_of_type_init)
    EastType *east_type_type
    EastType *east_ir_type
    EastType *east_ir_type_with_refs

    void east_type_of_type_init()

    IRNode *east_ir_from_value(EastValue *value)
    EastValue *east_type_to_value(EastType *type)
    EastType *east_type_from_value(EastValue *value)

    # Source maps: a fresh heap map holds one reference (the caller's); every
    # holder retains, the last release frees contents + struct. NULL-safe.
    EastSourceMap *east_source_map_new()
    void east_source_map_retain(EastSourceMap *sm)
    void east_source_map_release(EastSourceMap *sm)


# ─── key_bound.h ────────────────────────────────────────────────────────

cdef extern from "east/key_bound.h":
    # A bound of a key range (#1616): which bound a refusal names.
    ctypedef enum EastKeyBoundName:
        EAST_KEY_BOUND_FROM
        EAST_KEY_BOUND_TO
        EAST_KEY_BOUND_PREFIX

    # Why a bound's type is refused, in the words every runtime says, or NULL
    # for one that is taken; the caller frees the string. A NULL bound_type is
    # refused as no leading part of the key.
    char *east_key_bound_refusal(EastKeyBoundName name, EastType *key_type, EastType *bound_type)

