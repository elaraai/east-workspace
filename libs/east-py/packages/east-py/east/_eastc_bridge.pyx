# cython: boundscheck=False, wraparound=False, cdivision=True
# cython: language_level=3
# eastc: true
#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Conversion bridge between Python East types/values and east-c C types/values.

Memory management rules:
- py_type_to_c: returns a retained EastType*, caller must east_type_release()
- py_value_to_c: returns a retained EastValue*, caller must east_value_release()
- c_value_to_py: does NOT consume the C value (caller still owns it)
"""

cimport cython
from cpython.bytes cimport PyBytes_AS_STRING, PyBytes_GET_SIZE
from cpython.object cimport PyObject_TypeCheck, PyTypeObject
from cpython.unicode cimport PyUnicode_AsUTF8AndSize, PyUnicode_DecodeUTF8
from libc.stddef cimport size_t
from libc.stdint cimport uint64_t, int64_t, uint8_t, uintptr_t
from libc.stdlib cimport free, malloc, calloc
from libc.string cimport memcpy, strcmp, strdup
from libc.math cimport NAN, isnan

from east cimport _eastc

from datetime import UTC
from datetime import datetime as DateTime
from datetime import timedelta as TimeDelta

# Decode datetimes by epoch arithmetic, not fromtimestamp: Windows'
# fromtimestamp rejects pre-epoch (negative) values with EINVAL, and the
# arithmetic is exact for integer milliseconds where the float division
# was not.
_EPOCH_UTC = DateTime(1970, 1, 1, tzinfo=UTC)

import sys
import weakref

from east.types.values import (
    EastArray,
    EastBlob,
    EastDict,
    EastRef,
    EastSet,
    EastStruct,
    EastVariant,
    east_null,
    is_east_variant,
)

# Try to import Cython-accelerated struct/variant construction
_HAS_CY_STRUCT = False
_HAS_CY_VARIANT = False
try:
    from east.types._values_cy import CyEastStruct, cy_intern_keys, fast_create_struct
    _HAS_CY_STRUCT = True
except ImportError:
    pass
try:
    from east.types._values_cy import CyEastVariant, fast_create_variant
    _HAS_CY_VARIANT = True
except ImportError:
    pass

# Constants for function IR/captures access (must match compiler.py)
EAST_IR_ATTR = "_east_ir"
EAST_CAPTURES_ATTR = "_east_captures"

# Set on Python wrappers around C-side East functions (by _c_function_to_py).
# When _py_function_to_c sees this attribute it round-trips the wrapper to
# the original C EastValue* directly, preserving captures + any other
# internal state. Without this short-circuit, encoding a previously-decoded
# function loses its capture environment because the wrapper exposes
# captures only via the EAST_CAPTURES_ATTR dict — which _c_function_to_py
# leaves empty (the live captures are inside the C-side EastCompiledFn,
# not the Python wrapper).
EAST_C_HANDLE_ATTR = "_east_c_handle"


# ─── Text ─────────────────────────────────────────────────────────────────

cdef str well_formed(str text):
    """``text`` as an East String holds it, which is UTF-8: the two halves of a
    surrogate pair joined, and a lone half U+FFFD, as TypeScript writes one."""
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


cdef str message_text(const char *message):
    """What an east-c message says: C text, in which the bytes C0 80 stand for
    a NUL (``east/eval_result.h``)."""
    return (<bytes>message).replace(b"\xc0\x80", b"\0").decode("utf-8", "replace")


cdef str take_message(char *message, str otherwise):
    """What ``message`` says, freeing it; ``otherwise`` when there is none.
    "out of memory", whatever it says, when memory was refused on the way to
    it: the failure is told, and the next call is not failed by it."""
    if _eastc.east_memory_take_refusal():
        free(message)
        return "out of memory"
    if message == NULL:
        return otherwise
    try:
        return message_text(message)
    finally:
        free(message)


# ─── Memory ───────────────────────────────────────────────────────────────
#
# What adds to a C collection returns nothing: refused memory, it leaves out
# what it could not hold, and notes the refusal (``east/arena.h``). So a value
# is asked about where it crosses, either way, and wherever python fills a
# collection itself — or one short of its elements would be taken for whole.

cdef int check_memory() except -1:
    """Raises MemoryError when east-c was refused memory since it was last
    asked."""
    if _eastc.east_memory_take_refusal():
        raise MemoryError("out of memory")
    return 0


cdef inline _eastc.EastValue* _made(_eastc.EastValue* value) except NULL:
    """``value``, which east-c has just made, or MemoryError where it could
    not."""
    if value == NULL:
        _eastc.east_memory_take_refusal()
        raise MemoryError("out of memory")
    return value


# ─── Type cache ───────────────────────────────────────────────────────────
# Keyed by id(py_type). Each entry is (py_type_ref, EastType* as uintptr_t).
# The py_type_ref is stored to validate identity on lookup — id() values are
# reused after garbage collection, so we must verify the Python object is
# actually the same one, not just at the same address.
cdef dict _type_cache = {}

# The strong py_type_ref pins the Python object, so the cache is cleared
# wholesale when it grows past this bound — otherwise ad-hoc type
# construction (a fresh type object per call) accumulates pinned objects
# forever. Long-lived module-level types repopulate within one call.
cdef Py_ssize_t _TYPE_CACHE_MAX = 4096

# Recursive scope map for py_type_to_c: wrapper id → EastType* (uintptr_t),
# scoped to the wrapper's own conversion. A `ref(id)` inside the wrapper's
# inner resolves to the in-progress C wrapper pointer.
cdef dict _rec_id_ctx = {}


cdef void _type_cache_clear():
    """Release all cached C types."""
    cdef object key
    for key in list(_type_cache):
        entry = _type_cache[key]
        _eastc.east_type_release(<_eastc.EastType*><uintptr_t>entry[1])
    _type_cache.clear()


# ─── Well-known type singletons ──────────────────────────────────────────
# These are lazily populated on first access. Using east-c's pre-built
# types avoids the need to convert deeply recursive Python types.
cdef object _py_ir_type = None
cdef object _py_east_type_type = None
cdef bint _well_known_loaded = False

cdef void _load_well_known_types():
    global _py_ir_type, _py_east_type_type, _well_known_loaded
    if _well_known_loaded:
        return
    try:
        from east.types.type_of_type import IRType, EastTypeType
    except ImportError:
        # type_of_type is still loading: building these types asks east-c to
        # name them, which converts them, before the module holds them. A
        # later call finds them.
        return
    _py_ir_type = IRType
    _py_east_type_type = EastTypeType
    _well_known_loaded = True


# ─── py_type_to_c ─────────────────────────────────────────────────────────

cdef _eastc.EastType* py_type_to_c(object py_type) except NULL:
    """Convert a Python EastType (EastVariant) to an east-c EastType*.

    Returns a retained pointer. Caller must call east_type_release().
    Uses a cache keyed by id(py_type) with identity validation.
    Supports recursive types via _rec_id_ctx.
    """
    # Fast path for well-known recursive types — use east-c's pre-built types
    _load_well_known_types()
    if _py_ir_type is not None and py_type is _py_ir_type:
        if _eastc.east_ir_type == NULL:
            _eastc.east_type_of_type_init()
        _eastc.east_type_retain(_eastc.east_ir_type)
        return _eastc.east_ir_type
    if _py_east_type_type is not None and py_type is _py_east_type_type:
        if _eastc.east_type_type == NULL:
            _eastc.east_type_of_type_init()
        _eastc.east_type_retain(_eastc.east_type_type)
        return _eastc.east_type_type

    cdef object cache_key = id(py_type)
    cdef object entry = _type_cache.get(cache_key)
    cdef _eastc.EastType* result

    if entry is not None and entry[0] is py_type:
        result = <_eastc.EastType*><uintptr_t>entry[1]
        _eastc.east_type_retain(result)
        return result

    result = _py_type_to_c_impl(py_type)
    # Cache the result — retain an extra ref for the cache.
    # If a stale entry exists at this id, release its C type first.
    if entry is not None:
        _eastc.east_type_release(<_eastc.EastType*><uintptr_t>entry[1])
    elif len(_type_cache) >= _TYPE_CACHE_MAX:
        _type_cache_clear()
    _eastc.east_type_retain(result)
    _type_cache[cache_key] = (py_type, <uintptr_t>result)
    return result


cdef _eastc.EastType* _py_type_to_c_impl(object py_type) except NULL:
    """Convert without cache lookup. Returns retained pointer."""
    cdef str tag = py_type.type
    cdef _eastc.EastType* result
    cdef _eastc.EastType* elem
    cdef _eastc.EastType* key_type
    cdef _eastc.EastType* val_type
    cdef size_t count, i
    cdef const char** names
    cdef _eastc.EastType** types

    # Primitives — return retained pointer to singleton
    if tag == "Null":
        _eastc.east_type_retain(&_eastc.east_null_type)
        return &_eastc.east_null_type
    elif tag == "Boolean":
        _eastc.east_type_retain(&_eastc.east_boolean_type)
        return &_eastc.east_boolean_type
    elif tag == "Integer":
        _eastc.east_type_retain(&_eastc.east_integer_type)
        return &_eastc.east_integer_type
    elif tag == "Float":
        _eastc.east_type_retain(&_eastc.east_float_type)
        return &_eastc.east_float_type
    elif tag == "String":
        _eastc.east_type_retain(&_eastc.east_string_type)
        return &_eastc.east_string_type
    elif tag == "DateTime":
        _eastc.east_type_retain(&_eastc.east_datetime_type)
        return &_eastc.east_datetime_type
    elif tag == "Blob":
        _eastc.east_type_retain(&_eastc.east_blob_type)
        return &_eastc.east_blob_type
    elif tag == "Never":
        _eastc.east_type_retain(&_eastc.east_never_type)
        return &_eastc.east_never_type

    # Array, Set, Ref, Vector, Matrix — single element type
    elif tag == "Array":
        return _convert_single_child_type(py_type.value, 0)
    elif tag == "Set":
        return _convert_single_child_type(py_type.value, 1)
    elif tag == "Ref":
        return _convert_single_child_type(py_type.value, 2)
    elif tag == "Vector":
        return _convert_single_child_type(py_type.value, 3)
    elif tag == "Matrix":
        return _convert_single_child_type(py_type.value, 4)

    # Dict — key + value types
    elif tag == "Dict":
        return _convert_dict_type(py_type.value)

    # Struct — named fields
    elif tag == "Struct":
        return _convert_struct_type(py_type.value)

    # Variant — named cases
    elif tag == "Variant":
        return _convert_variant_type(py_type.value)

    # Function / AsyncFunction
    elif tag == "Function":
        return _convert_function_type(py_type.value, is_async=False)
    elif tag == "AsyncFunction":
        return _convert_function_type(py_type.value, is_async=True)

    # Recursive — the id form, `ref(id) | wrapper({id, inner})`, the one East
    # spelling on every runtime (east/src/type_of_type.ts). A wrapper creates
    # the C cycle wrapper, registers its id so inner refs resolve to it, and
    # interns the closed cycle so structurally identical recursive types share
    # one canonical C pointer.
    elif tag == "Recursive":
        payload = py_type.value
        if payload.type == "wrapper":
            rec_id = payload.value["id"]
            result = _eastc.east_recursive_type_new()
            # A wrapper inside another of its id (crafted bytes; no writer
            # nests one) shadows it, and gives the binding back when done.
            outer = _rec_id_ctx.get(rec_id)
            _rec_id_ctx[rec_id] = <uintptr_t>result
            try:
                elem = py_type_to_c(payload.value["inner"])
            finally:
                if outer is None:
                    del _rec_id_ctx[rec_id]
                else:
                    _rec_id_ctx[rec_id] = outer
            _eastc.east_recursive_type_set(result, elem)
            _eastc.east_type_release(elem)
            return _eastc.east_recursive_type_intern(result)
        if payload.type == "ref":
            if payload.value not in _rec_id_ctx:
                raise ValueError(f"Recursive ref {payload.value} outside its wrapper scope")
            result = <_eastc.EastType*><uintptr_t>_rec_id_ctx[payload.value]
            _eastc.east_type_retain(result)
            return result
        raise ValueError(f"Unknown Recursive dialect case: {payload.type}")

    else:
        raise ValueError(f"Unknown type tag: {tag}")


cdef _eastc.EastType* _convert_struct_type(object fields) except NULL:
    """Convert struct fields list to C struct type."""
    cdef size_t count = len(fields)
    cdef const char** c_names = <const char**>malloc(count * sizeof(const char*))
    cdef _eastc.EastType** c_types = <_eastc.EastType**>malloc(count * sizeof(_eastc.EastType*))
    cdef size_t i
    cdef list py_name_bytes = []

    if c_names == NULL or c_types == NULL:
        free(c_names)
        free(c_types)
        raise MemoryError()

    try:
        for i in range(count):
            field = fields[i]
            name_bytes = field["name"].encode("utf-8")
            py_name_bytes.append(name_bytes)
            c_names[i] = <const char*>PyBytes_AS_STRING(name_bytes)
            c_types[i] = py_type_to_c(field["type"])

        result = _eastc.east_struct_type(c_names, c_types, count)

        for i in range(count):
            _eastc.east_type_release(c_types[i])

        return result
    except:
        for j in range(i):
            _eastc.east_type_release(c_types[j])
        raise
    finally:
        free(c_names)
        free(c_types)


cdef _eastc.EastType* _convert_variant_type(object cases) except NULL:
    """Convert variant cases list to C variant type."""
    cdef size_t count = len(cases)
    cdef const char** c_names = <const char**>malloc(count * sizeof(const char*))
    cdef _eastc.EastType** c_types = <_eastc.EastType**>malloc(count * sizeof(_eastc.EastType*))
    cdef size_t i
    cdef list py_name_bytes = []

    if c_names == NULL or c_types == NULL:
        free(c_names)
        free(c_types)
        raise MemoryError()

    try:
        for i in range(count):
            case = cases[i]
            name_bytes = case["name"].encode("utf-8")
            py_name_bytes.append(name_bytes)
            c_names[i] = <const char*>PyBytes_AS_STRING(name_bytes)
            c_types[i] = py_type_to_c(case["type"])

        result = _eastc.east_variant_type(c_names, c_types, count)

        for i in range(count):
            _eastc.east_type_release(c_types[i])

        return result
    except:
        for j in range(i):
            _eastc.east_type_release(c_types[j])
        raise
    finally:
        free(c_names)
        free(c_types)


cdef _eastc.EastType* _convert_single_child_type(object child_py, int kind) except NULL:
    """Convert a single-child structural type.

    kind: 0=Array 1=Set 2=Ref 3=Vector 4=Matrix.
    """
    cdef _eastc.EastType* elem = py_type_to_c(child_py)
    cdef _eastc.EastType* result

    if kind == 0:
        result = _eastc.east_array_type(elem)
    elif kind == 1:
        result = _eastc.east_set_type(elem)
    elif kind == 2:
        result = _eastc.east_ref_type(elem)
    elif kind == 3:
        result = _eastc.east_vector_type(elem)
    else:
        result = _eastc.east_matrix_type(elem)
    _eastc.east_type_release(elem)
    return result


cdef _eastc.EastType* _convert_dict_type(object value) except NULL:
    """Convert a Dict type to C."""
    cdef _eastc.EastType* key_type = py_type_to_c(value["key"])
    cdef _eastc.EastType* val_type
    cdef _eastc.EastType* result

    try:
        val_type = py_type_to_c(value["value"])
    except:
        _eastc.east_type_release(key_type)
        raise
    result = _eastc.east_dict_type(key_type, val_type)
    _eastc.east_type_release(key_type)
    _eastc.east_type_release(val_type)
    return result


cdef _eastc.EastType* _convert_function_type(object value, bint is_async) except NULL:
    """Convert function type to C."""
    cdef object inputs = value["inputs"]
    cdef size_t num_inputs = len(inputs)
    cdef _eastc.EastType** input_types = <_eastc.EastType**>malloc(num_inputs * sizeof(_eastc.EastType*))
    cdef _eastc.EastType* output_type = NULL
    cdef size_t i, j

    if input_types == NULL and num_inputs > 0:
        raise MemoryError()

    # Zero-init so the finally block releases exactly what was converted,
    # whether py_type_to_c raises on an input, on the output, or not at all.
    for i in range(num_inputs):
        input_types[i] = NULL

    try:
        for i in range(num_inputs):
            input_types[i] = py_type_to_c(inputs[i])

        output_type = py_type_to_c(value["output"])

        # The constructors retain inputs/output; our references are dropped
        # in the finally block.
        if is_async:
            return _eastc.east_async_function_type(input_types, num_inputs, output_type)
        else:
            return _eastc.east_function_type(input_types, num_inputs, output_type)
    finally:
        if output_type != NULL:
            _eastc.east_type_release(output_type)
        for j in range(num_inputs):
            if input_types[j] != NULL:
                _eastc.east_type_release(input_types[j])
        free(input_types)


# ─── c_value_to_py ────────────────────────────────────────────────────────

# Top-level C→py decode counter. Per-element decode paths (the historical
# decode-the-whole-collection-then-probe implementations) enter here once per
# element, so a test can pin an operation's decode count at O(1); children of
# one legitimate decode recurse through _c_value_to_py_impl and do not count.
cdef long _decode_entries = 0


def decode_stats():
    """Total top-level C→python value decodes (see counter comment above)."""
    return _decode_entries


# Element-level crossings (#1357): every read or write of a C collection's
# element through a proxy — an array element decoded, a dict entry written, a
# set probed — crosses the bridge once, with its fields' gets. The platform
# bridge reads this before and after a python platform function's body and
# reports the difference to the profiler, so a bridge-bound function shows
# itself in a run's own profile. Monotonic; nested platform calls count
# toward the outer body too.
cdef uint64_t _bridge_crossings = 0


cdef uint64_t bridge_crossings() noexcept:
    return _bridge_crossings


cdef void _bridge_crossings_add(size_t n) noexcept:
    global _bridge_crossings
    _bridge_crossings += n


def bridge_crossing_count():
    """The element-level crossings so far (see the counter comment above)."""
    return _bridge_crossings


cdef object c_value_to_py(_eastc.EastValue *val, _eastc.EastType *c_type):
    """Convert a C EastValue to a Python object.

    Does NOT consume the C value — caller still owns it.
    Uses a pointer→object dict to preserve backreference aliasing.
    Raises MemoryError for a value east-c had no memory to make whole; NULL is
    one it could not read out of a collection.
    """
    global _decode_entries
    _made(val)
    check_memory()
    _decode_entries += 1
    cdef dict alias_map = {}
    return _c_value_to_py_impl(val, c_type, alias_map)


# Bounded intern table for short boxed strings (issue #255): repeated slab
# strings — categories, ids — box to the same python object, deduplicating
# memory and enabling identity-fast equality downstream. Content-keyed and
# cleared wholesale when full, so growth is bounded by unique short strings.
cdef dict _str_intern = {}
cdef Py_ssize_t _STR_INTERN_MAX_LEN = 64
cdef Py_ssize_t _STR_INTERN_MAX_SIZE = 1 << 16


cdef inline object _box_string(_eastc.EastValue *val):
    # An East String is UTF-8. "replace" is strict decoding for that, and for
    # bytes a platform function's C code made a String of that are not, it reads
    # U+FFFD, as every decoder does, where strict would raise.
    s = PyUnicode_DecodeUTF8(
        val.data.string.data,
        <Py_ssize_t>val.data.string.len,
        b"replace",
    )
    if <Py_ssize_t>val.data.string.len <= _STR_INTERN_MAX_LEN:
        cached = _str_intern.get(s)
        if cached is not None:
            return cached
        if len(_str_intern) >= _STR_INTERN_MAX_SIZE:
            _str_intern.clear()
        _str_intern[s] = s
    return s


cdef object _c_value_to_py_impl(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    """Inner conversion with aliasing tracking."""
    cdef _eastc.EastTypeKind kind = c_type.kind
    cdef int64_t millis
    cdef uintptr_t ptr_key
    cdef _eastc.EastType *paged_type

    # A lazy paged collection (issue #621): once hydrated, convert the eager
    # child; while live, wrap the SAME proxy classes over the paged value —
    # their accessors answer from the pager, so a platform function keeps
    # the compiled body's O(segment) cost model instead of paying a whole
    # decode at the call boundary.
    if val.kind == _eastc.EAST_VAL_PAGED:
        if val.data.paged.hydrated != NULL:
            return _c_value_to_py_impl(val.data.paged.hydrated, c_type, alias_map)
        paged_type = c_type
        while paged_type.kind == _eastc.EAST_TYPE_RECURSIVE and paged_type.data.recursive.node != NULL:
            paged_type = paged_type.data.recursive.node
        ptr_key = <uintptr_t>val
        cached = alias_map.get(ptr_key)
        if cached is not None:
            return cached
        if paged_type.kind == _eastc.EAST_TYPE_ARRAY:
            return _c_array_to_py(val, paged_type, alias_map)
        if paged_type.kind == _eastc.EAST_TYPE_SET:
            return _c_set_to_py(val, paged_type, alias_map)
        if paged_type.kind == _eastc.EAST_TYPE_DICT:
            return _c_dict_to_py(val, paged_type, alias_map)
        raise ValueError(
            f"paged value declared with non-collection type kind {paged_type.kind}")

    if kind == _eastc.EAST_TYPE_NULL:
        # Canonical NullType value is the east_null sentinel, matching what
        # construction/coercion produce — not a bare Python None. Returning None
        # here made a decoded `none` compare unequal to the `none` constant and
        # disagree with is_east_null.
        return east_null

    elif kind == _eastc.EAST_TYPE_BOOLEAN:
        return val.data.boolean

    elif kind == _eastc.EAST_TYPE_INTEGER:
        return val.data.integer

    elif kind == _eastc.EAST_TYPE_FLOAT:
        return val.data.float64

    elif kind == _eastc.EAST_TYPE_STRING:
        return _box_string(val)

    elif kind == _eastc.EAST_TYPE_DATETIME:
        millis = val.data.datetime
        return _EPOCH_UTC + TimeDelta(milliseconds=millis)

    elif kind == _eastc.EAST_TYPE_BLOB:
        return EastBlob((<char*>val.data.blob.data)[:val.data.blob.len])

    # Mutable types that support backreferences — check alias map
    elif kind == _eastc.EAST_TYPE_ARRAY:
        ptr_key = <uintptr_t>val
        cached = alias_map.get(ptr_key)
        if cached is not None:
            return cached
        return _c_array_to_py(val, c_type, alias_map)

    elif kind == _eastc.EAST_TYPE_SET:
        ptr_key = <uintptr_t>val
        cached = alias_map.get(ptr_key)
        if cached is not None:
            return cached
        return _c_set_to_py(val, c_type, alias_map)

    elif kind == _eastc.EAST_TYPE_DICT:
        ptr_key = <uintptr_t>val
        cached = alias_map.get(ptr_key)
        if cached is not None:
            return cached
        return _c_dict_to_py(val, c_type, alias_map)

    elif kind == _eastc.EAST_TYPE_STRUCT:
        return _c_struct_to_py(val, c_type, alias_map)

    elif kind == _eastc.EAST_TYPE_VARIANT:
        return _c_variant_to_py(val, c_type, alias_map)

    elif kind == _eastc.EAST_TYPE_REF:
        ptr_key = <uintptr_t>val
        cached = alias_map.get(ptr_key)
        if cached is not None:
            return cached
        return _c_ref_to_py(val, c_type, alias_map)

    elif kind == _eastc.EAST_TYPE_VECTOR:
        return _tensors().c_vector_to_py(<uintptr_t>val, <uintptr_t>c_type)

    elif kind == _eastc.EAST_TYPE_MATRIX:
        return _tensors().c_matrix_to_py(<uintptr_t>val, <uintptr_t>c_type)

    elif kind == _eastc.EAST_TYPE_RECURSIVE:
        # Resolve through recursive wrapper — value tree is finite so no loop.
        # Each is read once: one that names a child twice at every level has
        # two to the power of its levels paths to the last.
        key = (<uintptr_t>val, <uintptr_t>c_type)
        cached = alias_map.get(key)
        if cached is None:
            cached = alias_map[key] = _c_value_to_py_impl(val, c_type.data.recursive.node, alias_map)
        return cached

    elif kind == _eastc.EAST_TYPE_FUNCTION or kind == _eastc.EAST_TYPE_ASYNC_FUNCTION:
        return _c_function_to_py(val, c_type, alias_map)

    else:
        raise ValueError(f"Unknown C type kind: {kind}")


cdef object _c_array_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    cdef _eastc.EastType *elem_c = c_type.data.element
    py_elem_type = _c_type_tag_to_py_type(elem_c)
    result = EastArrayProxy._wrap(py_elem_type, <uintptr_t>val, <uintptr_t>elem_c)
    alias_map[<uintptr_t>val] = result
    return result


cdef object _c_set_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    cdef _eastc.EastType *elem_c = c_type.data.element
    py_elem_type = _c_type_tag_to_py_type(elem_c)
    result = EastSetProxy._wrap(py_elem_type, <uintptr_t>val, <uintptr_t>elem_c)
    alias_map[<uintptr_t>val] = result
    return result


cdef object _c_dict_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    cdef _eastc.EastType *key_c = c_type.data.dict.key
    cdef _eastc.EastType *val_c = c_type.data.dict.value
    py_key_type = _c_type_tag_to_py_type(key_c)
    py_val_type = _c_type_tag_to_py_type(val_c)
    result = EastDictProxy._wrap(py_key_type, py_val_type, <uintptr_t>val, <uintptr_t>key_c, <uintptr_t>val_c)
    alias_map[<uintptr_t>val] = result
    return result


cdef object _c_struct_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    cdef size_t n = val.data.struct_.num_fields
    cdef size_t i
    cdef list keys_list = []
    cdef list vals_list = []

    for i in range(n):
        keys_list.append(_eastc.east_struct_field_name(val, i).decode("utf-8"))
        vals_list.append(_c_value_to_py_impl(
            val.data.struct_.field_values[i],
            c_type.data.struct_.fields[i].type,
            alias_map,
        ))

    cdef tuple keys = tuple(keys_list)
    cdef tuple values = tuple(vals_list)

    if _HAS_CY_STRUCT:
        interned_keys, key_index = cy_intern_keys(keys)
        return fast_create_struct(interned_keys, key_index, values)
    else:
        return EastStruct._from_tuples(keys, values)


cdef object _c_variant_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    cdef const char* case_tag = val.data.variant.case_tag
    cdef str case_name = case_tag.decode("utf-8") if case_tag != NULL else ""
    cdef size_t case_idx = val.data.variant.case_idx
    cdef _eastc.EastType *case_type

    # Use the value's own type — case_idx is relative to the type the value
    # was created with, which is stored on val.data.variant.type.
    cdef _eastc.EastType *vt = val.data.variant.type
    cdef size_t ci
    if vt != NULL and vt.kind == _eastc.EAST_TYPE_RECURSIVE:
        vt = vt.data.recursive.node
    if (vt == NULL or vt.kind != _eastc.EAST_TYPE_VARIANT) and c_type != NULL:
        # Some east-c builtins construct variants without a value-side type
        # (e.g. SetFirstMap's none); fall back to the declared decode type.
        vt = c_type
        if vt.kind == _eastc.EAST_TYPE_RECURSIVE:
            vt = vt.data.recursive.node
    if vt == NULL or vt.kind != _eastc.EAST_TYPE_VARIANT:
        raise ValueError(f"Invalid variant: case={case_name} idx={case_idx}")
    if case_idx >= vt.data.variant.num_cases:
        # case_idx unset/stale — resolve the case by NAME against the type
        case_idx = <size_t>-1
        for ci in range(vt.data.variant.num_cases):
            if case_tag != NULL and strcmp(vt.data.variant.cases[ci].name, case_tag) == 0:
                case_idx = ci
                break
        if case_idx == <size_t>-1:
            raise ValueError(f"Invalid variant: case={case_name} idx={val.data.variant.case_idx}")
    case_type = vt.data.variant.cases[case_idx].type

    py_value = _c_value_to_py_impl(val.data.variant.value, case_type, alias_map)

    if _HAS_CY_VARIANT:
        return fast_create_variant(case_name, py_value)
    else:
        return EastVariant(case_name, py_value)


cdef object _c_ref_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    cdef _eastc.EastType *inner_c = c_type.data.element
    result = EastRefProxy(<uintptr_t>val, <uintptr_t>inner_c)
    alias_map[<uintptr_t>val] = result
    return result


# ---------------------------------------------------------------------------
# Vectors, Matrices and numpy columns.
#
# They cross through `_tensor_bridge`, which calls numpy's C API: Cython makes a
# module that cimports numpy import numpy as the module loads, so it is imported
# here the first time a value needs it, and a process whose values hold no
# Vector, Matrix or numpy column never loads numpy (#1128).
# ---------------------------------------------------------------------------

cdef object _tensor_module = None


cdef object _tensors():
    """`east._tensor_bridge`, imported on first use."""
    global _tensor_module
    if _tensor_module is None:
        from east import _tensor_bridge
        _tensor_module = _tensor_bridge
    return _tensor_module


def _release_c_function(uintptr_t val_ptr, uintptr_t output_type_ptr, tuple input_type_ptrs):
    """Release the C function value + its retained input/output types.

    Run as a weakref finalizer when the Python wrapper is collected — the
    wrapper is a plain closure (it carries IR/handle attributes), so it has no
    __dealloc__ of its own to return these references to east-c.
    """
    if val_ptr != 0:
        _eastc.east_value_release(<_eastc.EastValue*>val_ptr)
    if output_type_ptr != 0:
        _eastc.east_type_release(<_eastc.EastType*>output_type_ptr)
    for p in input_type_ptrs:
        if <uintptr_t>p != 0:
            _eastc.east_type_release(<_eastc.EastType*><uintptr_t>p)


cdef object _c_function_to_py(_eastc.EastValue *val, _eastc.EastType *c_type, dict alias_map):
    """Convert a C function value to a Python callable.

    Instead of extracting IR and recompiling in Python, keeps the C function
    and returns a wrapper that calls east_call. The function executes entirely
    in east-c.
    """
    if val == NULL:
        raise ValueError("NULL function value")
    if val.kind != _eastc.EAST_VAL_FUNCTION:
        raise ValueError(f"Expected EAST_VAL_FUNCTION, got kind {val.kind}")

    # Retain the C function value — the wrapper will own a reference
    _eastc.east_value_retain(val)
    cdef uintptr_t val_ptr = <uintptr_t>val

    # Get the output type for converting results back to Python
    cdef _eastc.EastType *fn_c_type = c_type
    if fn_c_type.kind == _eastc.EAST_TYPE_RECURSIVE:
        fn_c_type = fn_c_type.data.recursive.node
    cdef _eastc.EastType *output_type = fn_c_type.data.function.output
    _eastc.east_type_retain(output_type)
    cdef uintptr_t output_type_ptr = <uintptr_t>output_type

    # Get input types for converting arguments to C
    cdef size_t num_inputs = fn_c_type.data.function.num_inputs
    input_type_ptrs = []
    for i in range(num_inputs):
        _eastc.east_type_retain(fn_c_type.data.function.inputs[i])
        input_type_ptrs.append(<uintptr_t>fn_c_type.data.function.inputs[i])

    def call_eastc_function(*args):
        """Python wrapper that calls the C function via east_call.
        Delegates to _compiler_eastc.so to share _Thread_local with builtins."""
        from east.runtime._compiler_eastc import _invoke_c_function_py
        return _invoke_c_function_py(val_ptr, input_type_ptrs, output_type_ptr, args)

    # The wrapper owns one retain on the function value + its input/output types
    # (acquired above). It is a plain closure, so release them when it is
    # collected. The finalizer holds only the integer pointers, not the wrapper,
    # so it does not keep the wrapper alive.
    weakref.finalize(call_eastc_function, _release_c_function,
                     val_ptr, output_type_ptr, tuple(input_type_ptrs))

    # Attach the C-side EastValue* handle so that _py_function_to_c can
    # round-trip this wrapper back to its original C value (preserving the
    # capture environment and any other internal state). The wrapper holds one
    # retain on the value (acquired above), which keeps the handle valid for its
    # whole lifetime, so the handle fast path always covers the round-trip — no
    # need to also decode source_ir into a Python value here (that conversion
    # was never read back, and its container proxies retained IR sub-values for
    # the wrapper's whole lifetime).
    object.__setattr__(call_eastc_function, EAST_C_HANDLE_ATTR, val_ptr)

    return call_eastc_function


# ─── Helper: C type → Python EastType (EastVariant) ───────────────────────

# Completed conversions, for the life of the process: C type pointer → the
# python type a top-level conversion of it built (#636). A finished top-level
# conversion is self-contained — every `ref(id)` in it is bound by a wrapper
# in it — so replaying it for the same pointer is exactly what a fresh
# conversion would build: a fresh conversion of a recursive wrapper mints a
# scope id and interns to the SAME canonical wrapper, at the price of a deep
# structural comparison per crossing (143,410 of them, for the 2 distinct
# types of one 300-line corpus program, before this cache). Each entry
# retains its C type, so the pointer cannot be released and recycled under
# the key; east-c interns types, so a repeated crossing IS the same pointer.
# The reverse twin of the forward _type_cache: bounded, cleared wholesale.
cdef dict _rev_type_cache = {}
cdef Py_ssize_t _REV_TYPE_CACHE_MAX = 4096


cdef void _rev_type_cache_clear():
    """Release every retained C type and drop the entries."""
    cdef object key
    for key in list(_rev_type_cache):
        _eastc.east_type_release(<_eastc.EastType*><uintptr_t>key)
    _rev_type_cache.clear()


# Within ONE conversion: C type pointer → python type for the subtrees that
# completed with no recursive scope open (see _c_type_tag_to_py_type_inner).
# Scoped to the conversion, never across: a subtree finished INSIDE a
# wrapper's scope may carry that wrapper's refs.
cdef dict _py_type_cache = {}

# In-progress recursive scopes: C recursive-wrapper pointer → the python
# scope id minted for it. A RECURSIVE pointer re-hit while its own inner is
# being converted becomes `ref(id)`. Scoped alongside _py_type_cache.
cdef dict _rev_rec_ids = {}


cdef object _c_type_tag_to_py_type(_eastc.EastType *c_type):
    """Convert a C EastType* to a Python EastVariant type descriptor.

    Top-level entry point. The two well-known recursive types answer by
    pointer identity with their python singletons (the forward fast path,
    mirrored); every other pointer answers from _rev_type_cache after its
    first conversion. A miss runs one scoped conversion — _py_type_cache and
    _rev_rec_ids are cleared on entry and exit, so the within-call entries
    never outlive the reconstruction they belong to — and caches the
    completed result under a retained pointer. Sub-conversions go through
    _c_type_tag_to_py_type_inner and never consult the cross-call cache: a
    pointer met inside an open recursive scope must convert as `ref(id)`,
    not as the self-contained wrapper a top-level conversion of it builds.
    """
    cdef uintptr_t key = <uintptr_t>c_type
    _load_well_known_types()
    if _py_ir_type is not None and _eastc.east_ir_type != NULL and c_type == _eastc.east_ir_type:
        return _py_ir_type
    if (_py_east_type_type is not None and _eastc.east_type_type != NULL
            and c_type == _eastc.east_type_type):
        return _py_east_type_type
    hit = _rev_type_cache.get(key)
    if hit is not None:
        return hit
    _py_type_cache.clear()
    _rev_rec_ids.clear()
    try:
        result = _c_type_tag_to_py_type_inner(c_type)
    finally:
        _py_type_cache.clear()
        _rev_rec_ids.clear()
    if len(_rev_type_cache) >= _REV_TYPE_CACHE_MAX:
        _rev_type_cache_clear()
    _eastc.east_type_retain(c_type)
    _rev_type_cache[key] = result
    return result


cdef object _c_type_tag_to_py_type_inner(_eastc.EastType *c_type):
    """Convert one node within the current top-level conversion's scope.

    Owns the within-call cache. A node is cached only when it completed with
    NO recursive scope active: C types are interned, so a structurally shared
    subtree containing `ref(id)` back-references WILL be re-hit outside the
    wrapper that binds them — replaying it there would let a ref escape its
    wrapper, which the id dialect never allows (a re-hit outside the scope
    instead re-converts the shared pointer into a fresh, self-contained
    wrapper). A subtree finished with no scope open cannot contain free refs
    and is safe to replay anywhere.
    """
    cdef uintptr_t key = <uintptr_t>c_type
    cached = _py_type_cache.get(key)
    if cached is not None:
        return cached

    result = _c_type_tag_to_py_type_impl(c_type, key)

    if not _rev_rec_ids:
        _py_type_cache[key] = result
    return result


cdef object _c_type_tag_to_py_type_impl(_eastc.EastType *c_type, uintptr_t key):
    cdef _eastc.EastTypeKind kind = c_type.kind

    # RECURSIVE wrapper: emit `wrapper({id, inner})` under the id east-c
    # names the type by, a hash of its type table (the id every runtime gives
    # it), with self-references inside the inner emitted as `ref(id)`. The
    # built wrapper is interned through types.py's registry so every
    # in-process route to the same structure converges on one canonical
    # wrapper.
    if kind == _eastc.EAST_TYPE_RECURSIVE:
        if c_type.data.recursive.node == NULL:
            raise ValueError("recursive wrapper type has no node set")
        existing = _rev_rec_ids.get(key)
        if existing is not None:
            return EastVariant("Recursive", EastVariant("ref", existing))
        from east.types.types import _intern_recursive_wrapper
        rec_id = _eastc.east_type_structural_id(c_type)
        _rev_rec_ids[key] = rec_id
        try:
            inner = _c_type_tag_to_py_type_inner(c_type.data.recursive.node)
        finally:
            del _rev_rec_ids[key]
        return _intern_recursive_wrapper(
            EastVariant("Recursive", EastVariant("wrapper", {"id": rec_id, "inner": inner}))
        )

    # Primitives (no children, no cycle risk)
    if kind == _eastc.EAST_TYPE_NULL:
        return EastVariant("Null", None)
    elif kind == _eastc.EAST_TYPE_BOOLEAN:
        return EastVariant("Boolean", None)
    elif kind == _eastc.EAST_TYPE_INTEGER:
        return EastVariant("Integer", None)
    elif kind == _eastc.EAST_TYPE_FLOAT:
        return EastVariant("Float", None)
    elif kind == _eastc.EAST_TYPE_STRING:
        return EastVariant("String", None)
    elif kind == _eastc.EAST_TYPE_DATETIME:
        return EastVariant("DateTime", None)
    elif kind == _eastc.EAST_TYPE_BLOB:
        return EastVariant("Blob", None)
    elif kind == _eastc.EAST_TYPE_NEVER:
        return EastVariant("Never", None)

    # Containers — recurse into children; cycles are broken at the recursive
    # wrapper pointer, so containers need no cycle bookkeeping of their own.
    if kind == _eastc.EAST_TYPE_ARRAY:
        return EastVariant("Array", _c_type_tag_to_py_type_inner(c_type.data.element))
    elif kind == _eastc.EAST_TYPE_SET:
        return EastVariant("Set", _c_type_tag_to_py_type_inner(c_type.data.element))
    elif kind == _eastc.EAST_TYPE_VECTOR:
        return EastVariant("Vector", _c_type_tag_to_py_type_inner(c_type.data.element))
    elif kind == _eastc.EAST_TYPE_MATRIX:
        return EastVariant("Matrix", _c_type_tag_to_py_type_inner(c_type.data.element))
    elif kind == _eastc.EAST_TYPE_REF:
        return EastVariant("Ref", _c_type_tag_to_py_type_inner(c_type.data.element))
    elif kind == _eastc.EAST_TYPE_DICT:
        k = _c_type_tag_to_py_type_inner(c_type.data.dict.key)
        v = _c_type_tag_to_py_type_inner(c_type.data.dict.value)
        return EastVariant("Dict", EastStruct({"key": k, "value": v}))

    if kind == _eastc.EAST_TYPE_FUNCTION or kind == _eastc.EAST_TYPE_ASYNC_FUNCTION:
        inputs = []
        for i in range(c_type.data.function.num_inputs):
            inputs.append(_c_type_tag_to_py_type_inner(c_type.data.function.inputs[i]))
        output = _c_type_tag_to_py_type_inner(c_type.data.function.output)
        from east.types.type_of_type import EastTypeType
        if kind == _eastc.EAST_TYPE_FUNCTION:
            result = EastVariant("Function", EastStruct({
                "inputs": inputs,
                "output": output,
            }))
        else:
            result = EastVariant("AsyncFunction", EastStruct({
                "inputs": inputs,
                "output": output,
            }))
        return result

    if kind == _eastc.EAST_TYPE_STRUCT:
        fields = []
        for i in range(c_type.data.struct_.num_fields):
            name = c_type.data.struct_.fields[i].name.decode("utf-8")
            ftype = _c_type_tag_to_py_type_inner(c_type.data.struct_.fields[i].type)
            fields.append(EastStruct({"name": name, "type": ftype}))
        return EastVariant("Struct", fields)
    elif kind == _eastc.EAST_TYPE_VARIANT:
        cases = []
        for i in range(c_type.data.variant.num_cases):
            name = c_type.data.variant.cases[i].name.decode("utf-8")
            ctype = _c_type_tag_to_py_type_inner(c_type.data.variant.cases[i].type)
            cases.append(EastStruct({"name": name, "type": ctype}))
        return EastVariant("Variant", cases)

    raise ValueError(f"Unknown C type kind: {kind}")


# ─── py_value_to_c ────────────────────────────────────────────────────────

# Non-reentrancy latch for _c_type_str: printing a type runs a fresh
# py→C conversion of its EastTypeType value, and if THAT conversion fails,
# its error message formats via _c_type_str again — each level descends
# without ever raising past a guard, so the mutual recursion only ends at
# C-stack exhaustion (a hard SIGSEGV on Windows' 1 MiB stack). One level of
# pretty-printing is all an error message needs; nested levels degrade to
# the placeholder.
cdef bint _in_type_str = False


cdef str _c_type_str(_eastc.EastType *t):
    """Readable form of a C type for error messages (error paths only)."""
    global _in_type_str
    if _in_type_str:
        return "<type>"
    _in_type_str = True
    try:
        from east.serialization.east_printer import print_east
        from east.types.type_of_type import EastTypeType
        return print_east(_c_type_tag_to_py_type(t), EastTypeType)
    except BaseException:
        return "<type>"
    finally:
        _in_type_str = False


cdef void _check_proxy_type(uintptr_t got_ptr, _eastc.EastType *want, str what) except *:
    """A C-backed proxy crosses by POINTER — verify its declared child type.

    The pointer fast path performs no per-element conversion, so this equality
    is the only check between the proxy's contents and the declared type. A
    mislabelled value reads fine (len, type labels) and corrupts memory only
    when an element is decoded, arbitrarily far from the cause (#467).
    Pointer equality is the common case (py_type_to_c interns per python type
    object), so the structural comparison rarely runs.
    """
    cdef _eastc.EastType *got = <_eastc.EastType*>got_ptr
    if got == want or got == NULL or want == NULL:
        return
    if not _eastc.east_type_equal(got, want):
        raise TypeError(
            f"C-backed value has {what} type {_c_type_str(got)} but "
            f"{_c_type_str(want)} was declared — refusing the by-pointer "
            "pass-through of a mislabelled value"
        )


cdef int64_t _epoch_millis(object when) except? -1:
    """``when`` in milliseconds since the epoch, exactly: ``timestamp()`` is a
    float of seconds, and a thousand of it may fall just short of the
    millisecond it stands for. A naive datetime is local time, as there."""
    delta = (when if when.tzinfo is not None else when.astimezone(UTC)) - _EPOCH_UTC
    return (delta.days * 86400 + delta.seconds) * 1000 + delta.microseconds // 1000


@cython.final
@cython.no_gc
cdef class _Remembered:
    """A python container and the value made of it at a type, held for as long
    as this is.

    A conversion remembers each container by its address, and one may go
    before the whole value is made: a Dict given one key twice lets the first
    value go, and a sequence may make its items as they are read. What is made
    next, in the same place, would be taken for it.

    One container met at two types is two values to East: ``other`` is what was
    made of it at another type. Only a conversion's map and another of these
    hold one, so no cycle goes through it and the collector need not follow
    it."""

    cdef object container
    cdef _eastc.EastType* c_type
    cdef _eastc.EastValue* value
    cdef _Remembered other

    def __dealloc__(self):
        _eastc.east_value_release(self.value)


cdef _eastc.EastValue* _remember(
    object container, _eastc.EastType* c_type, _eastc.EastValue* value, dict identity_map,
) except NULL:
    """``value``, just made of ``container`` at ``c_type``: what ``container``
    is wherever the conversion meets it again at that type. The caller's
    reference to it is released when it cannot be remembered."""
    cdef _Remembered held
    cdef _Remembered first
    try:
        held = _Remembered.__new__(_Remembered)
        held.container = container
        held.c_type = c_type
        _eastc.east_value_retain(value)
        held.value = value
        first = identity_map.setdefault(id(container), held)
        if first is not held:  # met at another type before
            held.other = first.other
            first.other = held
    except:
        _eastc.east_value_release(value)
        raise
    return value


cdef _eastc.EastValue* py_value_to_c(object val, _eastc.EastType *c_type) except NULL:
    """Convert a Python value to a C EastValue*.

    Returns a retained pointer. Caller must call east_value_release().
    Tracks Python id() for mutable types to preserve identity (backreferences),
    and holds what it tracks until the whole value is made (_Remembered).
    Raises MemoryError when east-c had no memory for the whole of it.
    """
    cdef dict identity_map = {}
    cdef _eastc.EastValue* result
    try:
        result = _py_value_to_c_impl(val, c_type, identity_map)
    except:
        # Told by what is raised.
        _eastc.east_memory_take_refusal()
        raise
    if _eastc.east_memory_take_refusal():
        _eastc.east_value_release(result)
        raise MemoryError("out of memory")
    return result


cdef _eastc.EastValue* _py_value_to_c_impl(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    """Inner conversion with identity tracking."""
    cdef _eastc.EastValue* result
    cdef const char* str_data
    cdef Py_ssize_t str_len
    cdef _Remembered first
    cdef _Remembered held

    # Resolve recursive wrappers up front so the proxy kind-guards below
    # compare against the structural kind, not EAST_TYPE_RECURSIVE.
    cdef _eastc.EastTypeKind kind = c_type.kind
    cdef bint recursive = kind == _eastc.EAST_TYPE_RECURSIVE
    while kind == _eastc.EAST_TYPE_RECURSIVE and c_type.data.recursive.node != NULL:
        c_type = c_type.data.recursive.node
        kind = c_type.kind

    # Fast path: if value is a C-backed proxy, reuse its pointer (no copy).
    # Guard each proxy against the expected type kind AND its declared
    # child type(s) — passing a wrong-shaped or mislabelled proxy by raw
    # pointer would hand east-c a union-mismatched value and cause a wild
    # deref at the next typed access (#467).
    #
    # Each proxy is told by a C type check, not isinstance: the proxy classes
    # derive from ABCs (MutableSequence and kin), whose isinstance runs a
    # python-level __instancecheck__, and this asks it of every value
    # converted — a fifth of a build's time (#1459). No class registers as a
    # virtual proxy, so the MRO answers the same.
    if PyObject_TypeCheck(val, <PyTypeObject*>EastArrayProxy):
        if kind != _eastc.EAST_TYPE_ARRAY:
            raise TypeError(f"EastArrayProxy supplied where C type kind {kind} expected")
        _check_proxy_type(<uintptr_t>val._c_elem_type_ptr, c_type.data.element, "Array element")
        result = <_eastc.EastValue*><uintptr_t>val._c_ptr
        _eastc.east_value_retain(result)
        return result
    if PyObject_TypeCheck(val, <PyTypeObject*>EastSetProxy):
        if kind != _eastc.EAST_TYPE_SET:
            raise TypeError(f"EastSetProxy supplied where C type kind {kind} expected")
        _check_proxy_type(<uintptr_t>val._c_elem_type_ptr, c_type.data.element, "Set element")
        result = <_eastc.EastValue*><uintptr_t>val._c_ptr
        _eastc.east_value_retain(result)
        return result
    if PyObject_TypeCheck(val, <PyTypeObject*>EastDictProxy):
        if kind != _eastc.EAST_TYPE_DICT:
            raise TypeError(f"EastDictProxy supplied where C type kind {kind} expected")
        _check_proxy_type(<uintptr_t>val._c_key_type_ptr, c_type.data.dict.key, "Dict key")
        _check_proxy_type(<uintptr_t>val._c_val_type_ptr, c_type.data.dict.value, "Dict value")
        result = <_eastc.EastValue*><uintptr_t>val._c_ptr
        _eastc.east_value_retain(result)
        return result
    if PyObject_TypeCheck(val, <PyTypeObject*>EastRefProxy):
        if kind != _eastc.EAST_TYPE_REF:
            raise TypeError(f"EastRefProxy supplied where C type kind {kind} expected")
        _check_proxy_type(<uintptr_t>val._c_inner_type_ptr, c_type.data.element, "Ref inner")
        result = <_eastc.EastValue*><uintptr_t>val._c_ptr
        _eastc.east_value_retain(result)
        return result

    # For mutable types (Array, Set, Dict, Ref), check identity map: what was
    # made of this container at this type. So too for a Struct or a Variant of a
    # recursive type: one that names a child twice at every level has two to the
    # power of its levels paths to the last. Of those only an EastStruct or an
    # EastVariant, which python refuses to change: a sequence may give one plain
    # dict for every row, filled again for each
    cdef bint remembered = (
        kind in (_eastc.EAST_TYPE_ARRAY, _eastc.EAST_TYPE_SET, _eastc.EAST_TYPE_DICT, _eastc.EAST_TYPE_REF)
        or (recursive and (PyObject_TypeCheck(val, <PyTypeObject*>EastStruct)
                           or PyObject_TypeCheck(val, <PyTypeObject*>EastVariant))))
    # A type has one address, but for the type of IR, which has another where it
    # is read back from bytes. So every address is asked first, and the types
    # compared only where none is this one
    if remembered:
        first = identity_map.get(id(val))
        held = first
        while held is not None and held.c_type != c_type:
            held = held.other
        if held is None:
            held = first
            while held is not None and not _eastc.east_type_equal(held.c_type, c_type):
                held = held.other
        if held is not None:
            _eastc.east_value_retain(held.value)
            return held.value

    if kind == _eastc.EAST_TYPE_NULL:
        return _eastc.east_null()

    elif kind == _eastc.EAST_TYPE_BOOLEAN:
        return _made(_eastc.east_boolean(<bint>val))

    elif kind == _eastc.EAST_TYPE_INTEGER:
        return _made(_eastc.east_integer(<int64_t>val))

    elif kind == _eastc.EAST_TYPE_FLOAT:
        return _made(_eastc.east_float(<double>val))

    elif kind == _eastc.EAST_TYPE_STRING:
        # The cached strict-UTF-8 fast path covers real text; a python str
        # holding surrogates — a file's name that is not UTF-8, a UTF-16
        # artifact — is rejected by it, and crosses well formed.
        try:
            str_data = PyUnicode_AsUTF8AndSize(val, &str_len)
        except UnicodeEncodeError:
            text = well_formed(val).encode("utf-8")
            return _made(_eastc.east_string_len(
                PyBytes_AS_STRING(<bytes>text), <size_t>PyBytes_GET_SIZE(<bytes>text)))
        return _made(_eastc.east_string_len(str_data, <size_t>str_len))

    elif kind == _eastc.EAST_TYPE_DATETIME:
        return _made(_eastc.east_datetime(_epoch_millis(val)))

    elif kind == _eastc.EAST_TYPE_BLOB:
        return _made(_eastc.east_blob(
            <const uint8_t*>PyBytes_AS_STRING(<bytes>val),
            <size_t>PyBytes_GET_SIZE(<bytes>val),
        ))

    elif kind == _eastc.EAST_TYPE_ARRAY:
        return _remember(val, c_type, _py_array_to_c(val, c_type, identity_map), identity_map)

    elif kind == _eastc.EAST_TYPE_SET:
        return _remember(val, c_type, _py_set_to_c(val, c_type, identity_map), identity_map)

    elif kind == _eastc.EAST_TYPE_DICT:
        return _remember(val, c_type, _py_dict_to_c(val, c_type, identity_map), identity_map)

    elif kind == _eastc.EAST_TYPE_STRUCT or kind == _eastc.EAST_TYPE_VARIANT:
        if kind == _eastc.EAST_TYPE_STRUCT:
            result = _py_struct_to_c(val, c_type, identity_map)
        else:
            result = _py_variant_to_c(val, c_type, identity_map)
        return _remember(val, c_type, result, identity_map) if remembered else result

    elif kind == _eastc.EAST_TYPE_REF:
        return _remember(val, c_type, _py_ref_to_c(val, c_type, identity_map), identity_map)

    elif kind == _eastc.EAST_TYPE_VECTOR:
        return <_eastc.EastValue*><uintptr_t>_tensors().py_vector_to_c(val, <uintptr_t>c_type)

    elif kind == _eastc.EAST_TYPE_MATRIX:
        return <_eastc.EastValue*><uintptr_t>_tensors().py_matrix_to_c(val, <uintptr_t>c_type)

    elif kind == _eastc.EAST_TYPE_RECURSIVE:
        return _py_value_to_c_impl(val, c_type.data.recursive.node, identity_map)

    elif kind == _eastc.EAST_TYPE_FUNCTION or kind == _eastc.EAST_TYPE_ASYNC_FUNCTION:
        return _py_function_to_c(val, c_type, identity_map)

    else:
        raise ValueError(f"Unknown C type kind: {kind}")


cdef _eastc.EastValue* _py_array_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    cdef _eastc.EastType *elem_c = c_type.data.element
    cdef _eastc.EastValue* arr = _made(_eastc.east_array_new(elem_c))
    cdef _eastc.EastValue* item_c
    cdef size_t i, n = len(val)

    try:
        for i in range(n):
            item_c = _py_value_to_c_impl(val[i], elem_c, identity_map)
            _eastc.east_array_push(arr, item_c)
            _eastc.east_value_release(item_c)
        return arr
    except:
        _eastc.east_value_release(arr)
        raise


cdef _eastc.EastValue* _py_set_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    cdef _eastc.EastType *elem_c = c_type.data.element
    cdef _eastc.EastValue* s = _made(_eastc.east_set_new(elem_c))
    cdef _eastc.EastValue* item_c

    try:
        for item in val:
            item_c = _py_value_to_c_impl(item, elem_c, identity_map)
            _eastc.east_set_insert(s, item_c)
            _eastc.east_value_release(item_c)
        return s
    except:
        _eastc.east_value_release(s)
        raise


cdef _eastc.EastValue* _py_dict_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    cdef _eastc.EastType *key_c = c_type.data.dict.key
    cdef _eastc.EastType *val_c = c_type.data.dict.value
    cdef _eastc.EastValue* d = _made(_eastc.east_dict_new(key_c, val_c))
    cdef _eastc.EastValue* k_c
    cdef _eastc.EastValue* v_c

    try:
        for k, v in val.items():
            k_c = _py_value_to_c_impl(k, key_c, identity_map)
            try:
                v_c = _py_value_to_c_impl(v, val_c, identity_map)
            except:
                _eastc.east_value_release(k_c)
                raise
            _eastc.east_dict_set(d, k_c, v_c)
            _eastc.east_value_release(k_c)
            _eastc.east_value_release(v_c)
        return d
    except:
        _eastc.east_value_release(d)
        raise


cdef _eastc.EastValue* _py_struct_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    cdef size_t n = c_type.data.struct_.num_fields
    cdef const char** c_names = <const char**>malloc(n * sizeof(const char*))
    cdef _eastc.EastValue** c_values = <_eastc.EastValue**>malloc(n * sizeof(_eastc.EastValue*))
    cdef _eastc.EastValue* result
    cdef size_t i
    cdef list name_bytes_list = []

    if c_names == NULL or c_values == NULL:
        free(c_names)
        free(c_values)
        raise MemoryError()

    try:
        for i in range(n):
            field_name = c_type.data.struct_.fields[i].name.decode("utf-8")
            name_bytes = field_name.encode("utf-8")
            name_bytes_list.append(name_bytes)
            c_names[i] = <const char*>PyBytes_AS_STRING(name_bytes)
            c_values[i] = _py_value_to_c_impl(val[field_name], c_type.data.struct_.fields[i].type, identity_map)

        result = _eastc.east_struct_new(c_names, c_values, n, c_type)

        for i in range(n):
            _eastc.east_value_release(c_values[i])
    except:
        for j in range(i):
            _eastc.east_value_release(c_values[j])
        raise
    finally:
        free(c_names)
        free(c_values)
    return _made(result)


cdef _eastc.EastValue* _py_variant_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    # A non-variant here is a type-level bug at the caller (e.g. a String
    # where an Option was declared, #467) — name it instead of dying with
    # an AttributeError on `.type`.
    if not is_east_variant(val):
        raise TypeError(
            f"expected an East variant value for {_c_type_str(c_type)}, "
            f"got {type(val).__name__} — construct with variant()/some()/none"
        )
    cdef str case_name = val.type
    cdef object case_value = val.value
    cdef size_t i
    cdef _eastc.EastType *case_type = NULL
    cdef bytes case_name_bytes = case_name.encode("utf-8")

    for i in range(c_type.data.variant.num_cases):
        if c_type.data.variant.cases[i].name.decode("utf-8") == case_name:
            case_type = c_type.data.variant.cases[i].type
            break

    if case_type == NULL:
        raise ValueError(f"Unknown variant case: {case_name}")

    cdef _eastc.EastValue* val_c = _py_value_to_c_impl(case_value, case_type, identity_map)
    cdef _eastc.EastValue* result = _eastc.east_variant_new(
        <const char*>PyBytes_AS_STRING(case_name_bytes), val_c, c_type
    )
    _eastc.east_value_release(val_c)
    return _made(result)


cdef _eastc.EastValue* _py_ref_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    cdef _eastc.EastType *inner_c = c_type.data.element
    cdef _eastc.EastValue* inner_val = _py_value_to_c_impl(val.value, inner_c, identity_map)
    cdef _eastc.EastValue* result = _eastc.east_ref_new(inner_val)
    _eastc.east_value_release(inner_val)
    return _made(result)


cdef _eastc.EastValue* _py_function_to_c(object val, _eastc.EastType *c_type, dict identity_map) except NULL:
    """Convert a Python function to a C function value for serialization.

    Fast path: if `val` is a Python wrapper around an existing C EastValue*
    (created by `_c_function_to_py` and tagged with EAST_C_HANDLE_ATTR),
    return that handle directly with an extra retain. This preserves the
    function's full state — including its captures Environment — which the
    Python wrapper does not surface via attributes.

    Fallback: rebuild a minimal EastCompiledFn from the function's
    EAST_IR_ATTR (and any captures in EAST_CAPTURES_ATTR). Used for
    Python-built functions that don't wrap a C value.
    """
    cdef uintptr_t handle_int
    cdef _eastc.EastValue* existing
    handle = getattr(val, EAST_C_HANDLE_ATTR, None)
    if handle is not None:
        handle_int = <uintptr_t>handle
        existing = <_eastc.EastValue*>handle_int
        if existing != NULL and existing.kind == _eastc.EAST_VAL_FUNCTION:
            _eastc.east_value_retain(existing)
            return existing

    # A compiled function carries its native function value on its handle —
    # pass it through, exactly like the decoded-wrapper fast path above. A
    # function converted into a Function-typed slot (an array of functions, a
    # struct field) must cross as its real closure: the IR-fallback carrier
    # below is encode-only, and CALLING it evaluates its Function node into
    # a fresh closure value that the caller then union-reads as the declared
    # output type — a pointer-sized integer where a result should be (#476 D).
    function_handle = getattr(val, "_eastc_handle", None)
    if function_handle is not None:
        handle_int = <uintptr_t>getattr(function_handle, "_fn_val", 0)
        existing = <_eastc.EastValue*>handle_int
        if existing != NULL and existing.kind == _eastc.EAST_VAL_FUNCTION:
            _eastc.east_value_retain(existing)
            return existing

    py_ir = getattr(val, EAST_IR_ATTR, None)
    if py_ir is None:
        raise RuntimeError(
            "Cannot serialize function: no IR attached. "
            "Functions must be compiled from East IR to be serializable."
        )

    # Compile the attached IR into a real closure and pass its function value
    # through. The hand-built carrier below is encode-only: its `ir` is the
    # Function node itself, so CALLING it evaluates that node into a fresh
    # closure value that the caller union-reads as the declared output type
    # (#476 D). Compiling covers both plain Function nodes and capture-baked
    # Block[Let…, Function] shapes with the exact wire shape either way. The
    # carrier remains only for the explicit-captures protocol (a non-empty
    # EAST_CAPTURES_ATTR dict), whose values live outside the IR.
    cdef uintptr_t baked_ptr
    if not getattr(val, EAST_CAPTURES_ATTR, None):
        from east.runtime.compiler import compile_from_value
        # A builder artifact carries the source map its loc_ids index (#626);
        # compiling under it keeps the closure's — and so the blob's — map.
        native = compile_from_value(
            py_ir, source_map=getattr(val, "_east_source_map", None))
        baked_ptr = <uintptr_t>getattr(
            getattr(native, "_eastc_handle", None), "_fn_val", 0)
        if baked_ptr != 0:
            existing = <_eastc.EastValue*>baked_ptr
            if existing != NULL and existing.kind == _eastc.EAST_VAL_FUNCTION:
                _eastc.east_value_retain(existing)
                return existing

    # Use east-c's internal IR type (handles deep recursion natively)
    if _eastc.east_ir_type == NULL:
        _eastc.east_type_of_type_init()

    cdef _eastc.EastType* ir_type = _eastc.east_ir_type
    if ir_type.kind == _eastc.EAST_TYPE_RECURSIVE:
        ir_type = ir_type.data.recursive.node

    cdef _eastc.EastValue* ir_c_val = py_value_to_c(py_ir, ir_type)

    # Parse the IR value into an IRNode for the compiled fn
    cdef _eastc.IRNode* ir_node = _eastc.east_ir_from_value(ir_c_val)
    if ir_node == NULL:
        _eastc.east_value_release(ir_c_val)
        raise RuntimeError(take_message(NULL, "Cannot serialize function: its IR is not valid"))

    # Build a minimal EastCompiledFn
    cdef _eastc.EastCompiledFn* fn = <_eastc.EastCompiledFn*>calloc(1, sizeof(_eastc.EastCompiledFn))
    if fn == NULL:
        _eastc.ir_node_release(ir_node)
        _eastc.east_value_release(ir_c_val)
        raise MemoryError()

    fn.ir = ir_node
    fn.source_ir = ir_c_val  # retained — fn owns it
    fn.captures = NULL
    fn.param_names = NULL
    fn.num_params = 0
    fn.platform = NULL
    fn.builtins = NULL

    # Convert capture values and store in a C Environment. From here on the
    # fn owns ir_node and ir_c_val, so a raising capture conversion must
    # tear the whole thing down via east_compiled_fn_free.
    capture_values = getattr(val, EAST_CAPTURES_ATTR, {})
    try:
        # The attached IR may be a bare Function node or a capture-baked
        # Block[Let…, Function] (the expression builder's and the replay's
        # hoisted-constant shape) — a Block declares no captures.
        fn_payload = py_ir["value"]
        captures_list = fn_payload["captures"] if "captures" in fn_payload else []
        if len(captures_list) > 0 and len(capture_values) > 0:
            _populate_fn_captures(fn, captures_list, capture_values, identity_map)
        # Evaluated with a capture lost, the closure would be another one.
        check_memory()
    except:
        _eastc.east_compiled_fn_free(fn)
        raise

    cdef _eastc.EastValue* result = _made(_eastc.east_function_value(fn))
    if py_ir.type not in ("Function", "AsyncFunction"):
        return result

    # Evaluate the Function node once against the populated captures env —
    # the unwrap _compile_from_ir_node performs — so the value that crosses
    # is the REAL closure: callable, serializable, and sharing its captured
    # values (via identity_map) with the surrounding conversion (#476 E).
    # The carrier itself stays encode-only: calling it would return a fresh
    # closure instead of a result.
    cdef _eastc.EvalResult unwrapped = _eastc.east_call(fn, NULL, 0)
    cdef _eastc.EastCompiledFn* closure_fn
    cdef _eastc.PlatformRegistry* cur_p
    cdef _eastc.BuiltinRegistry* cur_b
    if (unwrapped.status == _eastc.EVAL_OK or unwrapped.status == _eastc.EVAL_RETURN) \
            and unwrapped.value != NULL \
            and unwrapped.value.kind == _eastc.EAST_VAL_FUNCTION:
        closure_fn = unwrapped.value.data.function.compiled
        if closure_fn != NULL:
            # The closure inherited the carrier's NULL registries: it is
            # python's own, never read from stored data, so it takes the
            # thread's, and its platform calls are found.
            _eastc.east_get_thread_context(&cur_p, &cur_b)
            if closure_fn.builtins == NULL:
                closure_fn.builtins = cur_b
            if closure_fn.platform == NULL and cur_p != NULL:
                closure_fn.platform = cur_p
                _eastc.platform_registry_retain(cur_p)
        _eastc.east_value_release(result)
        return unwrapped.value
    cdef bint refused = unwrapped.error_message != NULL \
        and strcmp(unwrapped.error_message, b"out of memory") == 0
    if unwrapped.value != NULL:
        _eastc.east_value_release(unwrapped.value)
    _eastc.eval_result_free(&unwrapped)
    if refused:
        _eastc.east_value_release(result)
        raise MemoryError("out of memory")
    return result


cdef void _populate_fn_captures(_eastc.EastCompiledFn* fn, object captures_list, dict capture_values, dict identity_map) except *:
    """Populate captures on a compiled fn from Python capture values.

    Uses the shared identity_map so that capture values that are the same
    Python object as struct fields (etc.) map to the same C pointer.
    """
    cdef _eastc.EastType* cap_c_type
    cdef _eastc.EastValue* cap_c_val

    for cap_var in captures_list:
        cap_name = cap_var["value"]["name"]
        cap_type = cap_var["value"]["type"]

        if cap_name in capture_values:
            cap_c_type = py_type_to_c(cap_type)
            try:
                cap_c_val = _py_value_to_c_impl(capture_values[cap_name], cap_c_type, identity_map)
            finally:
                _eastc.east_type_release(cap_c_type)

            cap_name_bytes = cap_name.encode("utf-8")
            _env_set_capture(fn, cap_name_bytes, cap_c_val)
            _eastc.east_value_release(cap_c_val)


cdef void _env_set_capture(_eastc.EastCompiledFn* fn, bytes name, _eastc.EastValue* val):
    if fn.captures == NULL:
        fn.captures = _eastc.env_new(NULL)
    _eastc.env_set(fn.captures, <const char*>PyBytes_AS_STRING(name), val)


# ═══════════════════════════════════════════════════════════════════════════
#  C-Backed Proxy System
#
#  Mutable East values (Array, Set, Dict, Ref) decoded from C are wrapped
#  as proxies that hold a retained EastValue* pointer.  All reads/writes
#  go through C so mutations from east_call (C functions) and Python are
#  visible to both sides.
# ═══════════════════════════════════════════════════════════════════════════

# ─── cpdef helpers (callable from Python proxy methods via int pointers) ──

cdef inline bint _live_paged(_eastc.EastValue *v) noexcept:
    """Whether v is a paged wrapper still answering from its pager."""
    return v.kind == _eastc.EAST_VAL_PAGED and v.data.paged.hydrated == NULL


cdef int _raise_paged_error() except -1:
    """Raise the pager's posted message as an EastError (loud, never silent)."""
    msg = take_message(_eastc.east_builtin_get_error(), "beast2 v5: paged read failed")
    from east.runtime.errors import EastError
    raise EastError(msg, [])


cdef _eastc.EastValue* _paged_resolve(_eastc.EastValue *v) except NULL:
    """The eager collection behind v: v itself, or a paged wrapper's hydrated
    child — hydrating now if needed, exactly like the evaluator's
    hydrate-once-and-delegate rule for non-pager-served operations."""
    cdef _eastc.EastValue *h
    if v.kind != _eastc.EAST_VAL_PAGED:
        return v
    h = _eastc.east_paged_hydrated(v)
    if h == NULL:
        _raise_paged_error()
    return h


cpdef bint _proxy_is_live_paged(uintptr_t ptr):
    return _live_paged(<_eastc.EastValue*>ptr)


cdef int _paged_prepare(_eastc.EastValue *v) except -1:
    """Place a range's ends before its size or its segments are read.

    A range of a lazily opened Set or Dict (#1616) finds its rows at the first
    read that needs them, and the pager's count entries answer nothing for one
    whose ends cannot be placed — a corrupt blob's — so every read of them
    asks here first and raises the pager's reason. Nothing for a value that
    is no range, or that no longer reads from its pager."""
    if _live_paged(v) and not _eastc.east_beast2_pages_prepare(v.data.paged.pages):
        _raise_paged_error()
    return 0


def _paged_array_iter(uintptr_t ptr, uintptr_t elem_type_ptr):
    """Stream a live paged Array's elements one decoded segment at a time —
    the python twin of the evaluator's paged for-loop (O(segment) memory)."""
    cdef _eastc.EastValue *v = <_eastc.EastValue*>ptr
    cdef _eastc.Beast2Pages *pages = v.data.paged.pages
    cdef _eastc.EastValue *seg
    cdef size_t s, i, n
    cdef size_t seg_count = _eastc.east_beast2_pages_segment_count(pages)
    cdef list batch
    for s in range(seg_count):
        seg = _eastc.east_beast2_pages_segment(pages, s)
        if seg == NULL:
            _raise_paged_error()
        try:
            n = _eastc.east_array_len(seg)
            batch = [
                c_value_to_py(_eastc.east_array_get(seg, i), <_eastc.EastType*>elem_type_ptr)
                for i in range(n)
            ]
            _bridge_crossings_add(n)
        finally:
            _eastc.east_value_release(seg)
        yield from batch


def _paged_set_iter(uintptr_t ptr, uintptr_t elem_type_ptr):
    """Stream a live paged Set's elements one decoded segment at a time."""
    cdef _eastc.EastValue *v = <_eastc.EastValue*>ptr
    cdef _eastc.Beast2Pages *pages = v.data.paged.pages
    cdef _eastc.EastValue *seg
    cdef size_t s, i, n
    cdef size_t seg_count
    cdef list batch
    _paged_prepare(v)
    seg_count = _eastc.east_beast2_pages_segment_count(pages)
    for s in range(seg_count):
        seg = _eastc.east_beast2_pages_segment_disjoint(pages, s)
        if seg == NULL:
            _raise_paged_error()
        try:
            n = _eastc.east_set_len(seg)
            batch = [
                c_value_to_py(_eastc.east_set_at(seg, i), <_eastc.EastType*>elem_type_ptr)
                for i in range(n)
            ]
            _bridge_crossings_add(n)
        finally:
            _eastc.east_value_release(seg)
        yield from batch


def _paged_dict_items(uintptr_t ptr, uintptr_t key_type_ptr, uintptr_t val_type_ptr):
    """Stream a live paged Dict's (key, value) pairs one decoded segment at a
    time."""
    cdef _eastc.EastValue *v = <_eastc.EastValue*>ptr
    cdef _eastc.Beast2Pages *pages = v.data.paged.pages
    cdef _eastc.EastValue *seg
    cdef size_t s, i, n
    cdef size_t seg_count
    cdef list batch
    _paged_prepare(v)
    seg_count = _eastc.east_beast2_pages_segment_count(pages)
    for s in range(seg_count):
        seg = _eastc.east_beast2_pages_segment_disjoint(pages, s)
        if seg == NULL:
            _raise_paged_error()
        try:
            n = _eastc.east_dict_len(seg)
            batch = [
                (
                    c_value_to_py(_eastc.east_dict_key_at(seg, i), <_eastc.EastType*>key_type_ptr),
                    c_value_to_py(_eastc.east_dict_val_at(seg, i), <_eastc.EastType*>val_type_ptr),
                )
                for i in range(n)
            ]
            _bridge_crossings_add(n)
        finally:
            _eastc.east_value_release(seg)
        yield from batch


cpdef Py_ssize_t _proxy_array_len(uintptr_t ptr):
    return <Py_ssize_t>_eastc.east_array_len(<_eastc.EastValue*>ptr)

cpdef object _proxy_array_get(uintptr_t ptr, uintptr_t elem_type_ptr, Py_ssize_t index):
    global _bridge_crossings
    _bridge_crossings += 1
    cdef _eastc.EastValue *arr = <_eastc.EastValue*>ptr
    cdef Py_ssize_t n = <Py_ssize_t>_eastc.east_array_len(arr)
    cdef _eastc.EastValue *owned
    if index < 0:
        index += n
    if index < 0 or index >= n:
        raise IndexError("array index out of range")
    if _live_paged(arr):
        # Pager-served indexed read: an OWNED element from the LRU-cached
        # segment — never east_array_get, whose borrowed-return contract
        # hydrates the whole value.
        owned = _eastc.east_beast2_pages_element(arr.data.paged.pages, <size_t>index)
        if owned == NULL:
            _raise_paged_error()
        try:
            return c_value_to_py(owned, <_eastc.EastType*>elem_type_ptr)
        finally:
            _eastc.east_value_release(owned)
    if arr.kind == _eastc.EAST_VAL_PAGED:
        arr = arr.data.paged.hydrated
    cdef _eastc.EastValue *elem = arr.data.array.items[index]
    return c_value_to_py(elem, <_eastc.EastType*>elem_type_ptr)

cdef _guard_mutation(uintptr_t ptr, str container):
    """Parity with east-c's ITER_GUARD_*: the pythonic mutators respect the
    same ``iter_lock`` the native builtins check, so mutating a collection
    while any iterator (python or builtin) is live fails identically — and
    the frozen (task-input) brand refuses with the uniform cross-runtime
    message, exactly as the mutating builtins do."""
    if (<_eastc.EastValue*>ptr).iter_lock > 0:
        from east.runtime.errors import EastError
        raise EastError(f"Cannot modify {container} during iteration", [])
    if _eastc.east_value_frozen(<_eastc.EastValue*>ptr):
        from east.runtime.errors import EastError
        raise EastError((<bytes>_eastc.EAST_FROZEN_MUTATION_MSG).decode("utf-8"), [])


cpdef void _proxy_array_set(uintptr_t ptr, uintptr_t elem_type_ptr, Py_ssize_t index, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    _guard_mutation(ptr, "Array")
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef Py_ssize_t n = <Py_ssize_t>arr.data.array.len
    if index < 0:
        index += n
    if index < 0 or index >= n:
        raise IndexError("array index out of range")
    cdef _eastc.EastValue *new_val = py_value_to_c(value, <_eastc.EastType*>elem_type_ptr)
    _eastc.east_value_release(arr.data.array.items[index])
    arr.data.array.items[index] = new_val

cpdef void _proxy_array_push(uintptr_t ptr, uintptr_t elem_type_ptr, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    _guard_mutation(ptr, "Array")
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastValue *c_val = py_value_to_c(value, <_eastc.EastType*>elem_type_ptr)
    _eastc.east_array_push(arr, c_val)
    _eastc.east_value_release(c_val)
    check_memory()

cpdef void _proxy_array_clear(uintptr_t ptr):
    _guard_mutation(ptr, "Array")
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef size_t i
    for i in range(arr.data.array.len):
        _eastc.east_value_release(arr.data.array.items[i])
    arr.data.array.len = 0

cpdef void _proxy_array_reverse(uintptr_t ptr):
    _guard_mutation(ptr, "Array")
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef size_t n = arr.data.array.len
    cdef size_t i
    cdef _eastc.EastValue *tmp
    for i in range(n // 2):
        tmp = arr.data.array.items[i]
        arr.data.array.items[i] = arr.data.array.items[n - 1 - i]
        arr.data.array.items[n - 1 - i] = tmp

cpdef object _proxy_array_pop(uintptr_t ptr, uintptr_t elem_type_ptr, Py_ssize_t index):
    global _bridge_crossings
    _bridge_crossings += 1
    _guard_mutation(ptr, "Array")
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef Py_ssize_t n = <Py_ssize_t>arr.data.array.len
    if n == 0:
        raise IndexError("pop from empty array")
    if index < 0:
        index += n
    if index < 0 or index >= n:
        raise IndexError("pop index out of range")
    cdef _eastc.EastValue *elem = arr.data.array.items[index]
    result = c_value_to_py(elem, <_eastc.EastType*>elem_type_ptr)
    _eastc.east_value_release(elem)
    # Shift remaining elements
    cdef size_t i
    for i in range(<size_t>index, <size_t>(n - 1)):
        arr.data.array.items[i] = arr.data.array.items[i + 1]
    arr.data.array.len -= 1
    return result

cpdef Py_ssize_t _proxy_set_len(uintptr_t ptr) except -1:
    _paged_prepare(<_eastc.EastValue*>ptr)
    return <Py_ssize_t>_eastc.east_set_len(<_eastc.EastValue*>ptr)

cpdef void _proxy_set_add(uintptr_t ptr, uintptr_t elem_type_ptr, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    _guard_mutation(ptr, "Set")
    cdef _eastc.EastValue *s = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastValue *c_val = py_value_to_c(value, <_eastc.EastType*>elem_type_ptr)
    _eastc.east_set_insert(s, c_val)
    _eastc.east_value_release(c_val)
    check_memory()

cpdef bint _proxy_set_contains(uintptr_t ptr, uintptr_t elem_type_ptr, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    cdef _eastc.EastValue *s = <_eastc.EastValue*>ptr
    cdef _eastc.EastValue *c_val = py_value_to_c(value, <_eastc.EastType*>elem_type_ptr)
    cdef bint result
    cdef int rc
    if _live_paged(s):
        # The pager path directly: east_set_has degrades a read error to
        # False (its bool contract has no error channel); the python surface
        # raises instead.
        rc = _eastc.east_beast2_pages_get_key(s.data.paged.pages, c_val, NULL)
        _eastc.east_value_release(c_val)
        if rc == -1:
            _raise_paged_error()
        return rc == 1
    result = _eastc.east_set_has(s, c_val)
    _eastc.east_value_release(c_val)
    return result

cpdef void _proxy_set_remove(uintptr_t ptr, uintptr_t elem_type_ptr, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    _guard_mutation(ptr, "Set")
    cdef _eastc.EastValue *s = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastValue *c_val = py_value_to_c(value, <_eastc.EastType*>elem_type_ptr)
    if not _eastc.east_set_delete(s, c_val):
        err = _missing_key_error("Set", c_val, <_eastc.EastType*>elem_type_ptr)
        _eastc.east_value_release(c_val)
        raise err
    _eastc.east_value_release(c_val)

cpdef object _proxy_set_iter(uintptr_t ptr, uintptr_t elem_type_ptr):
    cdef _eastc.EastValue *s = <_eastc.EastValue*>ptr
    if _live_paged(s):
        return list(_paged_set_iter(ptr, elem_type_ptr))
    s = _paged_resolve(s)
    cdef size_t n = s.data.set.len
    cdef list result = []
    for i in range(n):
        result.append(c_value_to_py(_eastc.east_set_at(s, i), <_eastc.EastType*>elem_type_ptr))
    global _bridge_crossings
    _bridge_crossings += n
    return result

cpdef Py_ssize_t _proxy_dict_len(uintptr_t ptr) except -1:
    _paged_prepare(<_eastc.EastValue*>ptr)
    return <Py_ssize_t>_eastc.east_dict_len(<_eastc.EastValue*>ptr)

cdef object _missing_key_error(str container, _eastc.EastValue *c_key, _eastc.EastType *key_type):
    """A KeyError carrying east-c's message, with the key East-printed; a
    MemoryError when it is memory that was missing."""
    cdef size_t length = 0
    cdef char *printed = _eastc.east_print_value_len(c_key, key_type, &length)
    if printed == NULL:
        msg = "?"
    else:
        msg = (<bytes>printed[:length]).decode("utf-8", "replace")
        free(printed)
    if _eastc.east_memory_take_refusal():
        return MemoryError("out of memory")
    return KeyError(f"{container} does not contain key {msg}")

cpdef object _proxy_dict_get(uintptr_t ptr, uintptr_t key_type_ptr, uintptr_t val_type_ptr, object key):
    global _bridge_crossings
    _bridge_crossings += 1
    cdef _eastc.EastValue *d = <_eastc.EastValue*>ptr
    cdef _eastc.EastValue *c_key = py_value_to_c(key, <_eastc.EastType*>key_type_ptr)
    cdef _eastc.EastValue *owned = NULL
    cdef int rc
    if _live_paged(d):
        # Pager-served keyed read: fence bisect + the LRU-cached segment,
        # returning an OWNED value — never east_dict_get, whose
        # borrowed-return contract hydrates the whole value.
        rc = _eastc.east_beast2_pages_get_key(d.data.paged.pages, c_key, &owned)
        if rc == -1:
            _eastc.east_value_release(c_key)
            _raise_paged_error()
        if rc == 0:
            err = _missing_key_error("Dict", c_key, <_eastc.EastType*>key_type_ptr)
            _eastc.east_value_release(c_key)
            raise err
        _eastc.east_value_release(c_key)
        try:
            return c_value_to_py(owned, <_eastc.EastType*>val_type_ptr)
        finally:
            _eastc.east_value_release(owned)
    if d.kind == _eastc.EAST_VAL_PAGED:
        d = d.data.paged.hydrated
    cdef _eastc.EastValue *c_val = _eastc.east_dict_get(d, c_key)
    if c_val == NULL:
        err = _missing_key_error("Dict", c_key, <_eastc.EastType*>key_type_ptr)
        _eastc.east_value_release(c_key)
        raise err
    _eastc.east_value_release(c_key)
    return c_value_to_py(c_val, <_eastc.EastType*>val_type_ptr)

cpdef void _proxy_dict_set(uintptr_t ptr, uintptr_t key_type_ptr, uintptr_t val_type_ptr, object key, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    _guard_mutation(ptr, "Dict")
    cdef _eastc.EastValue *d = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastValue *c_key = py_value_to_c(key, <_eastc.EastType*>key_type_ptr)
    cdef _eastc.EastValue *c_val = py_value_to_c(value, <_eastc.EastType*>val_type_ptr)
    _eastc.east_dict_set(d, c_key, c_val)
    _eastc.east_value_release(c_key)
    _eastc.east_value_release(c_val)
    check_memory()

cpdef bint _proxy_dict_contains(uintptr_t ptr, uintptr_t key_type_ptr, object key):
    global _bridge_crossings
    _bridge_crossings += 1
    cdef _eastc.EastValue *d = <_eastc.EastValue*>ptr
    cdef _eastc.EastValue *c_key = py_value_to_c(key, <_eastc.EastType*>key_type_ptr)
    cdef bint result
    cdef int rc
    if _live_paged(d):
        # east_dict_has degrades a pager read error to False; raise instead.
        rc = _eastc.east_beast2_pages_get_key(d.data.paged.pages, c_key, NULL)
        _eastc.east_value_release(c_key)
        if rc == -1:
            _raise_paged_error()
        return rc == 1
    result = _eastc.east_dict_has(d, c_key)
    _eastc.east_value_release(c_key)
    return result

cpdef object _proxy_dict_items(uintptr_t ptr, uintptr_t key_type_ptr, uintptr_t val_type_ptr):
    cdef _eastc.EastValue *d = <_eastc.EastValue*>ptr
    if _live_paged(d):
        return list(_paged_dict_items(ptr, key_type_ptr, val_type_ptr))
    d = _paged_resolve(d)
    cdef size_t n = d.data.dict.len
    cdef list result = []
    for i in range(n):
        k = c_value_to_py(_eastc.east_dict_key_at(d, i), <_eastc.EastType*>key_type_ptr)
        v = c_value_to_py(_eastc.east_dict_val_at(d, i), <_eastc.EastType*>val_type_ptr)
        result.append((k, v))
    global _bridge_crossings
    _bridge_crossings += n
    return result

cpdef object _proxy_ref_get(uintptr_t ptr, uintptr_t inner_type_ptr):
    global _bridge_crossings
    _bridge_crossings += 1
    cdef _eastc.EastValue *ref = <_eastc.EastValue*>ptr
    return c_value_to_py(ref.data.ref.value, <_eastc.EastType*>inner_type_ptr)

cpdef void _proxy_ref_set(uintptr_t ptr, uintptr_t inner_type_ptr, object value):
    global _bridge_crossings
    _bridge_crossings += 1
    if _eastc.east_value_frozen(<_eastc.EastValue*>ptr):
        from east.runtime.errors import EastError
        raise EastError((<bytes>_eastc.EAST_FROZEN_MUTATION_MSG).decode("utf-8"), [])
    cdef _eastc.EastValue *c_val = py_value_to_c(value, <_eastc.EastType*>inner_type_ptr)
    _eastc.east_ref_set(<_eastc.EastValue*>ptr, c_val)
    _eastc.east_value_release(c_val)

cpdef bint _proxy_frozen(uintptr_t ptr):
    """Whether the C value at `ptr` carries the frozen (task-input) brand: a
    platform function keying a cache by a value's address asks this first
    (#1357 R24 — a frozen value cannot change under the address it holds)."""
    return _eastc.east_value_frozen(<_eastc.EastValue*>ptr)

cpdef void _proxy_retain(uintptr_t ptr):
    _eastc.east_value_retain(<_eastc.EastValue*>ptr)

cpdef void _proxy_release(uintptr_t ptr):
    _eastc.east_value_release(<_eastc.EastValue*>ptr)

cpdef void _proxy_type_retain(uintptr_t ptr):
    _eastc.east_type_retain(<_eastc.EastType*>ptr)

cpdef void _proxy_type_release(uintptr_t ptr):
    _eastc.east_type_release(<_eastc.EastType*>ptr)


cpdef object c_type_ptr_to_py_type(uintptr_t ptr):
    """Convert a C type pointer to a Python EastType object.

    One python type per C type for the life of the process (see
    _c_type_tag_to_py_type): the first conversion builds and interns it, and
    every later conversion of the same pointer returns that object.
    """
    return _c_type_tag_to_py_type(<_eastc.EastType*>ptr)


def c_function_value_type(uintptr_t fn_val_ptr):
    """The declared Function/AsyncFunction EastType of a C function value, or None.

    Reads the signature a decoded function wrapper (EAST_C_HANDLE_ATTR)
    carries C-side but never surfaced to python. Backs type_of's
    declared-type-first path (#476).
    """
    cdef _eastc.EastValue* v = <_eastc.EastValue*>fn_val_ptr
    if v == NULL or v.kind != _eastc.EAST_VAL_FUNCTION:
        return None
    cdef _eastc.EastCompiledFn* cf = v.data.function.compiled
    if cf == NULL:
        return None
    if cf.fn_type != NULL:
        return _c_type_tag_to_py_type(cf.fn_type)
    # beast2-decoded functions defer IR conversion and never stamp fn_type;
    # the declared type rides the source IR Function node's "type" field —
    # an EastTypeType value, so (homoiconically) its decode IS the py type.
    cdef _eastc.EastValue* tv
    if cf.source_ir != NULL and cf.source_ir.kind == _eastc.EAST_VAL_VARIANT:
        tv = _eastc.east_struct_get_field(cf.source_ir.data.variant.value, b"type")
        if tv != NULL:
            if _eastc.east_type_type == NULL:
                _eastc.east_type_of_type_init()
            return c_value_to_py(tv, _eastc.east_type_type)
    return None


def recursive_type_id(object py_wrapper):
    """The id every runtime writes the recursive type ``py_wrapper`` under.

    The first 62 bits of the SHA-256 of its type table — east-c's
    ``east_type_structural_id``, and TypeScript's ``recursiveTypeId`` — so it
    does not depend on the ids ``py_wrapper`` carries: ``recursive_type``
    builds a type under a provisional id and asks for its own here. The
    wrapper itself is converted uncached, since nothing converts it again.
    """
    cdef _eastc.EastType* c_type = _py_type_to_c_impl(py_wrapper)
    try:
        return _eastc.east_type_structural_id(c_type)
    finally:
        _eastc.east_type_release(c_type)


def key_bound_refusal(str name, object key_type, object bound_type):
    """Why a bound of a key range is refused, or ``None`` for one that is taken.

    east-c's ``east_key_bound_refusal`` (#1616): the one copy of the rule C
    and python share, in the words TypeScript refuses in. ``name`` is
    ``"from"``, ``"to"`` or ``"prefix"``; ``bound_type`` is the bound's East
    type, or ``None`` for a bound whose fields are not the key's first, which
    is refused as no leading part of the key.
    """
    cdef _eastc.EastKeyBoundName which
    if name == "from":
        which = _eastc.EAST_KEY_BOUND_FROM
    elif name == "to":
        which = _eastc.EAST_KEY_BOUND_TO
    elif name == "prefix":
        which = _eastc.EAST_KEY_BOUND_PREFIX
    else:
        raise ValueError(f"a key range's bound is 'from', 'to' or 'prefix', not {name!r}")
    cdef _eastc.EastType* c_key = py_type_to_c(key_type)
    cdef _eastc.EastType* c_bound = NULL
    cdef char* words = NULL
    try:
        if bound_type is not None:
            c_bound = py_type_to_c(bound_type)
        words = _eastc.east_key_bound_refusal(which, c_key, c_bound)
        if words == NULL:
            return None
        return words.decode("utf-8")
    finally:
        free(words)
        if c_bound != NULL:
            _eastc.east_type_release(c_bound)
        _eastc.east_type_release(c_key)


def canonicalize_type(object py_type):
    """Normalize a type value to the canonical in-process form.

    Round-trips through the C type system: the forward conversion interns
    the type C-side, and the reverse conversion emits the id-form Recursive
    dialect with wrappers canonicalized through types.py's recursive-type
    registry — so equal structures converge on one wrapper (and one id)
    regardless of where the input came from."""
    cdef _eastc.EastType* root = py_type_to_c(py_type)
    try:
        return _c_type_tag_to_py_type(root)
    finally:
        _eastc.east_type_release(root)


def resolve_child_type(object py_type, tuple steps):
    """The child type reached by ``steps``, canonically self-contained.

    Naive extraction (``t.value``) leaves ``Recursive(depth)`` markers
    pointing above the extracted root. This resolves through the C type
    system instead: the forward conversion interns the full recursive type,
    the C walk follows real child pointers, and the reverse conversion
    rebinds any back-edges relative to the extracted child — the same
    machinery every decode path already relies on, at arbitrary depth.

    Steps: ``"element"`` (Array/Set/Ref/Vector/Matrix), ``"key"``/``"value"``
    (Dict), ``("field", name)`` (Struct), ``("case", name)`` (Variant).
    """
    cdef _eastc.EastType* root = py_type_to_c(py_type)
    cdef _eastc.EastType* cur = root
    cdef size_t i
    cdef bytes name_b
    cdef bint found
    try:
        for step in steps:
            while cur.kind == _eastc.EAST_TYPE_RECURSIVE and cur.data.recursive.node != NULL:
                cur = cur.data.recursive.node
            if step == "element":
                cur = cur.data.element
            elif step == "key":
                cur = cur.data.dict.key
            elif step == "value":
                cur = cur.data.dict.value
            elif step == "output":
                cur = cur.data.function.output
            else:
                kind_, name = step
                name_b = name.encode("utf-8")
                found = False
                if kind_ == "field":
                    for i in range(cur.data.struct_.num_fields):
                        if strcmp(cur.data.struct_.fields[i].name, <const char*>name_b) == 0:
                            cur = cur.data.struct_.fields[i].type
                            found = True
                            break
                elif kind_ == "case":
                    for i in range(cur.data.variant.num_cases):
                        if strcmp(cur.data.variant.cases[i].name, <const char*>name_b) == 0:
                            cur = cur.data.variant.cases[i].type
                            found = True
                            break
                if not found:
                    raise KeyError(f"no {kind_} {name!r} on this type")
        return _c_type_tag_to_py_type(cur)
    finally:
        _eastc.east_type_release(root)


# ─── Proxy classes ────────────────────────────────────────────────────────

class EastArrayProxy(EastArray):
    """C-backed array proxy. All operations go through the C EastValue*."""

    __slots__ = ("_c_ptr", "_c_elem_type_ptr")

    def __init__(self, element_type, items=None):
        # User construction: allocate a live east-c array from birth.
        cdef _eastc.EastType *elem_c
        cdef _eastc.EastType *arr_t
        cdef _eastc.EastValue *arr
        object.__setattr__(self, "element_type", element_type)
        object.__setattr__(self, "_iteration_lock", 0)
        elem_c = py_type_to_c(element_type)
        if items is not None and not isinstance(items, (list, tuple)):
            items = list(items)
        if items:
            # One conversion for the whole batch: elements that share a python
            # object (aliased inner containers) share ONE C value, exactly as
            # a compiled NewArray preserves aliasing. Per-item pushes each ran
            # their own conversion and silently split the aliases.
            arr_t = _eastc.east_array_type(elem_c)
            arr = py_value_to_c(list(items), arr_t)
            _eastc.east_type_release(arr_t)
        else:
            arr = _made(_eastc.east_array_new(elem_c))
        self._c_ptr = <uintptr_t>arr
        self._c_elem_type_ptr = <uintptr_t>elem_c

    @staticmethod
    def _wrap(element_type, c_ptr, c_elem_type_ptr):
        # Wrap an existing live east-c value (from c_value_to_py); retains it.
        self = EastArrayProxy.__new__(EastArrayProxy)
        object.__setattr__(self, "element_type", element_type)
        object.__setattr__(self, "_iteration_lock", 0)
        self._c_ptr = c_ptr
        self._c_elem_type_ptr = c_elem_type_ptr
        _proxy_retain(c_ptr)
        _proxy_type_retain(c_elem_type_ptr)
        return self

    def __del__(self):
        # Tolerate a proxy whose __init__ never set _c_ptr (e.g. __new__ without
        # a completed __init__): a __del__ must not assume construction finished.
        if getattr(self, "_c_ptr", 0):
            _proxy_release(self._c_ptr)
            _proxy_type_release(getattr(self, "_c_elem_type_ptr", 0))

    def __len__(self):
        return _proxy_array_len(self._c_ptr)

    def __getitem__(self, index):
        if isinstance(index, slice):
            n = len(self)
            indices = range(*index.indices(n))
            return EastArray(self.element_type, [self[i] for i in indices])
        return _proxy_array_get(self._c_ptr, self._c_elem_type_ptr, index)

    def __setitem__(self, index, value):
        _proxy_array_set(self._c_ptr, self._c_elem_type_ptr, index, value)

    def __delitem__(self, index):
        _proxy_array_pop(self._c_ptr, self._c_elem_type_ptr, index)

    def __iter__(self):
        # Hold east-c's iter_lock for the life of the iterator: mutation
        # during a python for-loop fails exactly like East's for-loop.
        (<_eastc.EastValue*><uintptr_t>self._c_ptr).iter_lock += 1
        try:
            if _proxy_is_live_paged(self._c_ptr):
                # Segment-streaming walk — one decoded segment live at a
                # time, the paged for-loop's cost model.
                yield from _paged_array_iter(self._c_ptr, self._c_elem_type_ptr)
                return
            for i in range(len(self)):
                yield _proxy_array_get(self._c_ptr, self._c_elem_type_ptr, i)
        finally:
            (<_eastc.EastValue*><uintptr_t>self._c_ptr).iter_lock -= 1

    def __contains__(self, item):
        for elem in self:
            if elem == item:
                return True
        return False

    def push_last(self, item):
        # TS `pushLast`: the one-element push. `append(array)` (ArrayAppend)
        # and the python-iterable `extend` live on the base class.
        _proxy_array_push(self._c_ptr, self._c_elem_type_ptr, item)

    def insert(self, index, item):
        # Push then rotate into position
        self.push_last(item)
        n = len(self)
        if index < 0:
            index = max(0, n + index)
        if index >= n:
            return  # already at end
        # Shift: move last element to index position (append resolved any
        # paged wrapper to its hydrated child; shift the same collection).
        cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr)
        cdef _eastc.EastValue *tmp = arr.data.array.items[n - 1]
        for i in range(n - 1, index, -1):
            arr.data.array.items[i] = arr.data.array.items[i - 1]
        arr.data.array.items[index] = tmp

    def pop(self, index=-1):
        return _proxy_array_pop(self._c_ptr, self._c_elem_type_ptr, index)

    def remove(self, item):
        for i in range(len(self)):
            if _proxy_array_get(self._c_ptr, self._c_elem_type_ptr, i) == item:
                _proxy_array_pop(self._c_ptr, self._c_elem_type_ptr, i)
                return
        raise ValueError("item not in array")

    def clear(self):
        _proxy_array_clear(self._c_ptr)

    # `reverse()` / `sort()` are the PURE TypeScript spellings (new arrays),
    # inherited from EastArray; the in-place twins are `reverse_in_place()` /
    # `sort_in_place(by)` — the ArrayReverseInPlace / ArraySortInPlace
    # builtins, also on the base class.

    def __repr__(self):
        if len(self) == 0:
            return "[]"
        items = ", ".join(repr(item) for item in self)
        return f"[{items}]"

    def __eq__(self, other):
        if isinstance(other, (list, EastArray)):
            if len(self) != len(other):
                return False
            for a, b in zip(self, other):
                if a != b:
                    return False
            return True
        return NotImplemented

    def __hash__(self):
        raise TypeError("EastArray is mutable and cannot be hashed")


class EastSetProxy(EastSet):
    """C-backed set proxy."""

    __slots__ = ("_c_ptr", "_c_elem_type_ptr")

    def __init__(self, element_type, items=None):
        # User construction: allocate a live east-c set from birth, bulk-insert
        # items. No Python-side store. (Owns east_set_new's ref + py_type_to_c's ref.)
        cdef _eastc.EastType *elem_c
        cdef _eastc.EastValue *s
        object.__setattr__(self, "element_type", element_type)
        object.__setattr__(self, "_iteration_lock", 0)
        elem_c = py_type_to_c(element_type)
        s = _made(_eastc.east_set_new(elem_c))
        self._c_ptr = <uintptr_t>s
        self._c_elem_type_ptr = <uintptr_t>elem_c
        if items is not None:
            for item in items:
                _proxy_set_add(self._c_ptr, self._c_elem_type_ptr, item)

    @staticmethod
    def _wrap(element_type, c_ptr, c_elem_type_ptr):
        # Wrap an existing live east-c value (from c_value_to_py); retains it.
        self = EastSetProxy.__new__(EastSetProxy)
        object.__setattr__(self, "element_type", element_type)
        object.__setattr__(self, "_iteration_lock", 0)
        self._c_ptr = c_ptr
        self._c_elem_type_ptr = c_elem_type_ptr
        _proxy_retain(c_ptr)
        _proxy_type_retain(c_elem_type_ptr)
        return self

    def __del__(self):
        # Tolerate a proxy whose __init__ never set _c_ptr (e.g. __new__ without
        # a completed __init__): a __del__ must not assume construction finished.
        if getattr(self, "_c_ptr", 0):
            _proxy_release(self._c_ptr)
            _proxy_type_release(getattr(self, "_c_elem_type_ptr", 0))

    def __len__(self):
        return _proxy_set_len(self._c_ptr)

    def add(self, item):
        _proxy_set_add(self._c_ptr, self._c_elem_type_ptr, item)

    def remove(self, item):
        _proxy_set_remove(self._c_ptr, self._c_elem_type_ptr, item)

    def discard(self, item):
        try:
            self.remove(item)
        except KeyError:
            pass

    def clear(self):
        _guard_mutation(self._c_ptr, "Set")
        _eastc.east_set_clear(_paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr))

    def __contains__(self, item):
        return _proxy_set_contains(self._c_ptr, self._c_elem_type_ptr, item)

    def __iter__(self):
        # Hold east-c's iter_lock for the life of the iterator: mutation
        # during a python for-loop fails exactly like East's for-loop.
        (<_eastc.EastValue*><uintptr_t>self._c_ptr).iter_lock += 1
        try:
            if _proxy_is_live_paged(self._c_ptr):
                # Segment-streaming walk — one decoded segment live at a
                # time, the paged for-loop's cost model.
                yield from _paged_set_iter(self._c_ptr, self._c_elem_type_ptr)
                return
            for i in range(_proxy_set_len(self._c_ptr)):
                yield c_value_to_py(
                    _eastc.east_set_at(
                        _paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr), i),
                    <_eastc.EastType*><uintptr_t>self._c_elem_type_ptr)
        finally:
            (<_eastc.EastValue*><uintptr_t>self._c_ptr).iter_lock -= 1

    def __repr__(self):
        if len(self) == 0:
            return "{}"
        items = ", ".join(repr(item) for item in self)
        return f"{{{items}}}"

    def __eq__(self, other):
        if isinstance(other, EastSet):
            if len(self) != len(other):
                return False
            for item in self:
                if item not in other:
                    return False
            return True
        return NotImplemented


class EastDictProxy(EastDict):
    """C-backed dict proxy."""

    __slots__ = ("_c_ptr", "_c_key_type_ptr", "_c_val_type_ptr")

    def __init__(self, key_type, value_type, items=None):
        # User construction: allocate a live east-c dict from birth, bulk-insert.
        cdef _eastc.EastType *key_c
        cdef _eastc.EastType *val_c
        cdef _eastc.EastValue *d
        object.__setattr__(self, "key_type", key_type)
        object.__setattr__(self, "value_type", value_type)
        object.__setattr__(self, "_iteration_lock", 0)
        key_c = py_type_to_c(key_type)
        val_c = py_type_to_c(value_type)
        d = _made(_eastc.east_dict_new(key_c, val_c))
        self._c_ptr = <uintptr_t>d
        self._c_key_type_ptr = <uintptr_t>key_c
        self._c_val_type_ptr = <uintptr_t>val_c
        if items is not None:
            for key, value in items.items():
                _proxy_dict_set(self._c_ptr, self._c_key_type_ptr, self._c_val_type_ptr, key, value)

    @staticmethod
    def _wrap(key_type, value_type, c_ptr, c_key_type_ptr, c_val_type_ptr):
        # Wrap an existing live east-c value (from c_value_to_py); retains it.
        self = EastDictProxy.__new__(EastDictProxy)
        object.__setattr__(self, "key_type", key_type)
        object.__setattr__(self, "value_type", value_type)
        object.__setattr__(self, "_iteration_lock", 0)
        self._c_ptr = c_ptr
        self._c_key_type_ptr = c_key_type_ptr
        self._c_val_type_ptr = c_val_type_ptr
        _proxy_retain(c_ptr)
        _proxy_type_retain(c_key_type_ptr)
        _proxy_type_retain(c_val_type_ptr)
        return self

    def __del__(self):
        # Tolerate a proxy whose __init__ never set _c_ptr (e.g. __new__ without
        # a completed __init__): a __del__ must not assume construction finished.
        if getattr(self, "_c_ptr", 0):
            _proxy_release(self._c_ptr)
            _proxy_type_release(getattr(self, "_c_key_type_ptr", 0))
            _proxy_type_release(getattr(self, "_c_val_type_ptr", 0))

    def __len__(self):
        return _proxy_dict_len(self._c_ptr)

    def __getitem__(self, key):
        return _proxy_dict_get(self._c_ptr, self._c_key_type_ptr, self._c_val_type_ptr, key)

    def __setitem__(self, key, value):
        _proxy_dict_set(self._c_ptr, self._c_key_type_ptr, self._c_val_type_ptr, key, value)

    def __delitem__(self, key):
        _guard_mutation(self._c_ptr, "Dict")
        cdef _eastc.EastValue *d = _paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr)
        cdef _eastc.EastValue *c_key = py_value_to_c(key, <_eastc.EastType*><uintptr_t>self._c_key_type_ptr)
        if not _eastc.east_dict_delete(d, c_key):
            err = _missing_key_error("Dict", c_key, <_eastc.EastType*><uintptr_t>self._c_key_type_ptr)
            _eastc.east_value_release(c_key)
            raise err
        _eastc.east_value_release(c_key)

    def __contains__(self, key):
        return _proxy_dict_contains(self._c_ptr, self._c_key_type_ptr, key)

    def __iter__(self):
        # The keys, MATERIALIZED first: a `for k in d: d[k] = ...` loop
        # mutates during the walk, which a live items() generator (holding
        # east-c's iter_lock) would refuse.
        return iter([k for k, _v in self.items()])

    def items(self):
        # Hold east-c's iter_lock for the life of the iterator: mutation
        # during a python for-loop fails exactly like East's for-loop.
        (<_eastc.EastValue*><uintptr_t>self._c_ptr).iter_lock += 1
        try:
            if _proxy_is_live_paged(self._c_ptr):
                # Segment-streaming walk — one decoded segment live at a
                # time, the paged for-loop's cost model.
                yield from _paged_dict_items(
                    self._c_ptr, self._c_key_type_ptr, self._c_val_type_ptr)
                return
            for i in range(_proxy_dict_len(self._c_ptr)):
                yield (
                    c_value_to_py(
                        _eastc.east_dict_key_at(
                            _paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr), i),
                        <_eastc.EastType*><uintptr_t>self._c_key_type_ptr),
                    c_value_to_py(
                        _eastc.east_dict_val_at(
                            _paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr), i),
                        <_eastc.EastType*><uintptr_t>self._c_val_type_ptr),
                )
        finally:
            (<_eastc.EastValue*><uintptr_t>self._c_ptr).iter_lock -= 1

    # `keys()` is the TypeScript spelling — the east-c DictKeys SET, on the
    # base class; the python-boundary views are `items()` / `values()` and
    # iteration (which yields keys).

    def values(self):
        return [v for k, v in self.items()]

    def __repr__(self):
        if len(self) == 0:
            return "{:}"
        items = ", ".join(f"{repr(k)}: {repr(v)}" for k, v in self.items())
        return f"{{{items}}}"

    def __eq__(self, other):
        if isinstance(other, EastDict):
            if len(self) != len(other):
                return False
            for k, v in self.items():
                if k not in other or other[k] != v:
                    return False
            return True
        return NotImplemented

    def pop(self, key, *args):
        _guard_mutation(self._c_ptr, "Dict")
        cdef _eastc.EastValue *d = _paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr)
        cdef _eastc.EastValue *c_key = py_value_to_c(key, <_eastc.EastType*><uintptr_t>self._c_key_type_ptr)
        cdef _eastc.EastValue *c_val = _eastc.east_dict_pop(d, c_key)
        if c_val == NULL:
            if args:
                _eastc.east_value_release(c_key)
                return args[0]
            err = _missing_key_error("Dict", c_key, <_eastc.EastType*><uintptr_t>self._c_key_type_ptr)
            _eastc.east_value_release(c_key)
            raise err
        _eastc.east_value_release(c_key)
        result = c_value_to_py(c_val, <_eastc.EastType*><uintptr_t>self._c_val_type_ptr)
        _eastc.east_value_release(c_val)  # east_dict_pop handed us a ref to release
        return result

    def clear(self):
        _guard_mutation(self._c_ptr, "Dict")
        _eastc.east_dict_clear(_paged_resolve(<_eastc.EastValue*><uintptr_t>self._c_ptr))


class EastRefProxy(EastRef):
    """C-backed ref proxy."""

    __slots__ = ("_c_ptr", "_c_inner_type_ptr")

    def __init__(self, c_ptr, c_inner_type_ptr):
        # Don't call EastRef.__init__ — just set up the proxy
        self._c_ptr = c_ptr
        self._c_inner_type_ptr = c_inner_type_ptr
        _proxy_retain(c_ptr)
        _proxy_type_retain(c_inner_type_ptr)

    def __del__(self):
        # Tolerate a proxy whose __init__ never set _c_ptr (e.g. __new__ without
        # a completed __init__): a __del__ must not assume construction finished.
        if getattr(self, "_c_ptr", 0):
            _proxy_release(self._c_ptr)
            _proxy_type_release(getattr(self, "_c_inner_type_ptr", 0))

    @property
    def value(self):
        return _proxy_ref_get(self._c_ptr, self._c_inner_type_ptr)

    @value.setter
    def value(self, val):
        _proxy_ref_set(self._c_ptr, self._c_inner_type_ptr, val)


# ═══════════════════════════════════════════════════════════════════════════
#  Columnar interop (issue #255)
#
#  Struct-of-arrays views over Array<Struct> with one crossing per column
#  instead of one per row × field, plus bulk mutation entry points. Numeric
#  and boolean columns move through numpy buffers filled in C; strings box
#  once through the intern table.
# ═══════════════════════════════════════════════════════════════════════════


cdef bint _is_option_of(_eastc.EastType *t, _eastc.EastTypeKind inner_kind) noexcept:
    """Whether t is Option<inner_kind> = Variant{none: Null, some: inner_kind}."""
    if t == NULL or t.kind != _eastc.EAST_TYPE_VARIANT:
        return False
    if t.data.variant.num_cases != 2:
        return False
    if strcmp(t.data.variant.cases[0].name, b"none") != 0:
        return False
    if strcmp(t.data.variant.cases[1].name, b"some") != 0:
        return False
    return t.data.variant.cases[1].type.kind == inner_kind


cdef _eastc.EastValue *east_struct_get_field_checked(_eastc.EastValue *elem, const char *name) except NULL:
    cdef _eastc.EastValue *fval = _eastc.east_struct_get_field(elem, name)
    if fval == NULL:
        raise ValueError(f"struct element missing field '{name.decode('utf-8')}'")
    return fval


def _array_to_columns(uintptr_t ptr, uintptr_t elem_type_ptr, object fields,
                      Py_ssize_t start, Py_ssize_t stop):
    """Columnar view of an Array<Struct> slice: {field: ndarray | list}.

    Float/Integer/Boolean columns fill numpy arrays in C (Option<Float>
    becomes float64 with NaN for none); String columns box once with
    interning; any other field type falls back to a list of boxed values.
    """
    import numpy as np

    # Column extraction is a whole-value read — a paged wrapper resolves to
    # its hydrated child (once, cached), matching the evaluator's rule for
    # non-pager-served operations.
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastType *et = <_eastc.EastType*>elem_type_ptr
    if et == NULL or et.kind != _eastc.EAST_TYPE_STRUCT:
        raise TypeError("to_columns requires an Array of Struct elements")
    cdef Py_ssize_t n = <Py_ssize_t>arr.data.array.len
    if start < 0:
        start = 0
    if stop < 0 or stop > n:
        stop = n
    if stop < start:
        stop = start
    cdef Py_ssize_t rows = stop - start

    cdef size_t nf = et.data.struct_.num_fields
    cdef size_t f
    cdef Py_ssize_t i
    cdef _eastc.EastType *ftype
    cdef _eastc.EastValue *elem
    cdef _eastc.EastValue *fval
    cdef const char *fname_c
    cdef double[::1] dview
    cdef int64_t[::1] iview
    cdef uint8_t[::1] bview
    cdef dict out = {}

    wanted = set(fields) if fields is not None else None
    for f in range(nf):
        fname_c = et.data.struct_.fields[f].name
        fname = fname_c.decode("utf-8")
        if wanted is not None and fname not in wanted:
            continue
        if wanted is not None:
            wanted.discard(fname)
        ftype = et.data.struct_.fields[f].type

        if ftype.kind == _eastc.EAST_TYPE_FLOAT or _is_option_of(ftype, _eastc.EAST_TYPE_FLOAT):
            farr = np.empty(rows, dtype=np.float64)
            dview = farr
            if ftype.kind == _eastc.EAST_TYPE_FLOAT:
                for i in range(rows):
                    fval = east_struct_get_field_checked(arr.data.array.items[start + i], fname_c)
                    dview[i] = fval.data.float64
            else:
                for i in range(rows):
                    fval = east_struct_get_field_checked(arr.data.array.items[start + i], fname_c)
                    if strcmp(fval.data.variant.case_tag, b"some") == 0:
                        dview[i] = fval.data.variant.value.data.float64
                    else:
                        dview[i] = NAN
            out[fname] = farr
        elif ftype.kind == _eastc.EAST_TYPE_INTEGER:
            iarr = np.empty(rows, dtype=np.int64)
            iview = iarr
            for i in range(rows):
                fval = east_struct_get_field_checked(arr.data.array.items[start + i], fname_c)
                iview[i] = fval.data.integer
            out[fname] = iarr
        elif ftype.kind == _eastc.EAST_TYPE_BOOLEAN:
            barr = np.empty(rows, dtype=np.bool_)
            bview = barr.view(np.uint8)
            for i in range(rows):
                fval = east_struct_get_field_checked(arr.data.array.items[start + i], fname_c)
                bview[i] = 1 if fval.data.boolean else 0
            out[fname] = barr
        elif ftype.kind == _eastc.EAST_TYPE_STRING:
            slist = [None] * rows
            for i in range(rows):
                fval = east_struct_get_field_checked(arr.data.array.items[start + i], fname_c)
                slist[i] = _box_string(fval)
            out[fname] = slist
        else:
            # Generic fallback: still one pass, values boxed individually
            glist = [None] * rows
            for i in range(rows):
                fval = east_struct_get_field_checked(arr.data.array.items[start + i], fname_c)
                glist[i] = c_value_to_py(fval, ftype)
            out[fname] = glist

    if wanted:
        raise KeyError(f"to_columns: unknown field(s) {sorted(wanted)!r}")
    return out


def _array_from_columns(object element_type, dict columns):
    """Build a C-backed Array<Struct> from equal-length columns in one pass.

    float64/int64/bool numpy columns write through raw buffers; Option<Float>
    fields accept float64 with NaN meaning none; everything else goes through
    the generic converter per cell.
    """
    cdef _eastc.EastType *et = py_type_to_c(element_type)
    if et.kind != _eastc.EAST_TYPE_STRUCT:
        _eastc.east_type_release(et)
        raise TypeError("from_columns requires a Struct element type")

    cdef size_t nf = et.data.struct_.num_fields
    cdef size_t f
    cdef Py_ssize_t i, rows = -1
    cdef list py_cols = []
    cdef list np_keep = []
    cdef const char **names = NULL
    cdef _eastc.EastValue **values = NULL
    cdef void **dptr = NULL
    cdef int *tags = NULL  # 0 generic, 1 f64, 2 i64, 3 bool, 4 f64->Option<Float>
    cdef _eastc.EastValue *arr = NULL
    cdef _eastc.EastValue *sv
    cdef _eastc.EastValue *inner
    cdef _eastc.EastType *ftype
    cdef double dv
    cdef size_t built

    field_names = [et.data.struct_.fields[f].name.decode("utf-8") for f in range(nf)]
    extra = set(columns.keys()) - set(field_names)
    if extra:
        _eastc.east_type_release(et)
        raise KeyError(f"from_columns: column(s) {sorted(extra)!r} not in element type")
    # No column is a numpy array before numpy is imported.
    np = sys.modules.get("numpy")

    try:
        names = <const char**>malloc(nf * sizeof(char*))
        values = <_eastc.EastValue**>malloc(nf * sizeof(_eastc.EastValue*))
        dptr = <void**>malloc(nf * sizeof(void*))
        tags = <int*>malloc(nf * sizeof(int))
        if names == NULL or values == NULL or dptr == NULL or tags == NULL:
            raise MemoryError()

        for f in range(nf):
            names[f] = et.data.struct_.fields[f].name
            ftype = et.data.struct_.fields[f].type
            fname = field_names[f]
            if fname not in columns:
                raise KeyError(f"from_columns: missing column '{fname}'")
            col = columns[fname]
            clen = len(col)
            if rows < 0:
                rows = clen
            elif clen != rows:
                raise ValueError(
                    f"from_columns: column '{fname}' has {clen} rows, expected {rows}"
                )
            tags[f] = 0
            dptr[f] = NULL
            if np is not None and isinstance(col, np.ndarray):
                a = <object>col
                if a.dtype == np.float64 and a.flags["C_CONTIGUOUS"]:
                    if ftype.kind == _eastc.EAST_TYPE_FLOAT:
                        tags[f] = 1
                    elif _is_option_of(ftype, _eastc.EAST_TYPE_FLOAT):
                        tags[f] = 4
                elif a.dtype == np.int64 and a.flags["C_CONTIGUOUS"] and ftype.kind == _eastc.EAST_TYPE_INTEGER:
                    tags[f] = 2
                elif a.dtype == np.bool_ and a.flags["C_CONTIGUOUS"] and ftype.kind == _eastc.EAST_TYPE_BOOLEAN:
                    tags[f] = 3
                if tags[f] != 0:
                    np_keep.append(a)
                    dptr[f] = <void*><uintptr_t>_tensors().array_data(a)
            py_cols.append(col)

        if rows < 0:
            rows = 0

        arr = _made(_eastc.east_array_new(et))

        for i in range(rows):
            built = 0
            try:
                for f in range(nf):
                    if tags[f] == 1:
                        values[f] = _made(_eastc.east_float((<double*>dptr[f])[i]))
                    elif tags[f] == 2:
                        values[f] = _made(_eastc.east_integer((<int64_t*>dptr[f])[i]))
                    elif tags[f] == 3:
                        values[f] = _made(_eastc.east_boolean((<uint8_t*>dptr[f])[i] != 0))
                    elif tags[f] == 4:
                        dv = (<double*>dptr[f])[i]
                        ftype = et.data.struct_.fields[f].type
                        if isnan(dv):
                            values[f] = _made(_eastc.east_variant_new(b"none", _eastc.east_null(), ftype))
                        else:
                            inner = _made(_eastc.east_float(dv))
                            values[f] = _eastc.east_variant_new(b"some", inner, ftype)
                            _eastc.east_value_release(inner)
                            _made(values[f])
                    else:
                        values[f] = py_value_to_c(py_cols[f][i], et.data.struct_.fields[f].type)
                    built += 1
                sv = _made(_eastc.east_struct_new(names, values, nf, et))
                _eastc.east_array_push(arr, sv)
                _eastc.east_value_release(sv)
            finally:
                for f in range(built):
                    _eastc.east_value_release(values[f])

        check_memory()
        proxy = EastArrayProxy._wrap(element_type, <uintptr_t>arr, <uintptr_t>et)
        # _wrap retained its own value/type references; drop our value ref
        _eastc.east_value_release(arr)
        arr = NULL
        return proxy
    except BaseException:
        if arr != NULL:
            _eastc.east_value_release(arr)
        raise
    finally:
        free(names)
        free(values)
        free(dptr)
        free(tags)
        _eastc.east_type_release(et)


def _array_extend_bulk(uintptr_t ptr, uintptr_t elem_type_ptr, object items,
                       bint allow_c_copy):
    """Append many elements in one crossing (issue #255 bulk mutation).

    Fast paths: another C-backed array of the SAME element type (caller
    asserts via allow_c_copy) is copied C-to-C with no boxing;
    float64/int64/bool numpy arrays convert through raw buffers. Anything
    else marshals per item inside this single call. Raises MemoryError, with
    the array holding a first part of them, when memory runs out.
    """
    _guard_mutation(ptr, "Array")
    cdef _eastc.EastValue *arr = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastType *elem_t = <_eastc.EastType*>elem_type_ptr
    cdef _eastc.EastValue *src
    cdef _eastc.EastValue *c_val
    cdef Py_ssize_t i, n
    cdef const double *dp
    cdef const int64_t *ip
    cdef const uint8_t *bp

    src_ptr = getattr(items, "_c_ptr", None) if allow_c_copy else None
    if src_ptr is not None:
        # C-to-C: push retains each element; no python objects involved.
        # A paged source copies from its hydrated child (whole-value read).
        src = _paged_resolve(<_eastc.EastValue*><uintptr_t>src_ptr)
        if src.kind == _eastc.EAST_VAL_ARRAY:
            n = <Py_ssize_t>src.data.array.len
            for i in range(n):
                _eastc.east_array_push(arr, src.data.array.items[i])
            check_memory()
            return

    # No item list is a numpy array before numpy is imported.
    np = sys.modules.get("numpy")
    if np is not None and isinstance(items, np.ndarray):
        a = <object>items
        if a.dtype == np.float64 and a.flags["C_CONTIGUOUS"] and elem_t.kind == _eastc.EAST_TYPE_FLOAT:
            dp = <const double*><uintptr_t>_tensors().array_data(a)
            n = len(a)
            for i in range(n):
                c_val = _made(_eastc.east_float(dp[i]))
                _eastc.east_array_push(arr, c_val)
                _eastc.east_value_release(c_val)
            check_memory()
            return
        if a.dtype == np.int64 and a.flags["C_CONTIGUOUS"] and elem_t.kind == _eastc.EAST_TYPE_INTEGER:
            ip = <const int64_t*><uintptr_t>_tensors().array_data(a)
            n = len(a)
            for i in range(n):
                c_val = _made(_eastc.east_integer(ip[i]))
                _eastc.east_array_push(arr, c_val)
                _eastc.east_value_release(c_val)
            check_memory()
            return
        if a.dtype == np.bool_ and a.flags["C_CONTIGUOUS"] and elem_t.kind == _eastc.EAST_TYPE_BOOLEAN:
            bp = <const uint8_t*><uintptr_t>_tensors().array_data(a)
            n = len(a)
            for i in range(n):
                c_val = _made(_eastc.east_boolean(bp[i] != 0))
                _eastc.east_array_push(arr, c_val)
                _eastc.east_value_release(c_val)
            check_memory()
            return

    for item in items:
        c_val = py_value_to_c(item, elem_t)
        _eastc.east_array_push(arr, c_val)
        _eastc.east_value_release(c_val)
        check_memory()


def _dict_update_many(uintptr_t ptr, uintptr_t key_type_ptr, uintptr_t val_type_ptr,
                      object keys, object values,
                      uintptr_t combine_fn_ptr, object combine_py,
                      uintptr_t keys_arr_ptr=0, uintptr_t vals_arr_ptr=0,
                      Py_ssize_t n_c=-1):
    """Apply many (key, value) updates in one crossing (issue #255).

    On a key collision the combine function resolves the new value from
    (existing, incoming): combine_fn_ptr is a native East function value
    (invoked C-to-C via east_call), combine_py a python callable, and with
    neither the incoming value wins.

    Two input paths:

    * ``keys``/``values`` as python sequences — each element is converted with
      ``py_value_to_c``;
    * ``keys_arr_ptr``/``vals_arr_ptr`` as C-backed ``Array`` values, with
      ``n_c`` their length — elements are read straight out with
      ``east_array_get`` and never converted at all.

    The C-backed path exists because callers usually already HAVE C-backed
    arrays. Forcing them through python lists (which this function used to
    require) boxed every element C->python only for ``py_value_to_c`` to convert
    it back python->C: O(n) pointless round trips on the exact path whose
    contract promises the batch "crosses once". Measured on 61,238 nested-Option
    entries: 0.39s and +57MB peak RSS boxed, against 0.03s and +0MB by pointer.
    The boxing could also exhaust or corrupt memory on deeply nested values —
    MemoryError inside ``_box_string``, SIGSEGV under ``list_extend``.
    """
    _guard_mutation(ptr, "Dict")
    cdef _eastc.EastValue *d = _paged_resolve(<_eastc.EastValue*>ptr)
    cdef _eastc.EastType *kt = <_eastc.EastType*>key_type_ptr
    cdef _eastc.EastType *vt = <_eastc.EastType*>val_type_ptr
    cdef _eastc.EastValue *k_arr = <_eastc.EastValue*>keys_arr_ptr
    cdef _eastc.EastValue *v_arr = <_eastc.EastValue*>vals_arr_ptr
    cdef bint c_backed = keys_arr_ptr != 0 and vals_arr_ptr != 0
    cdef _eastc.EastValue *c_key
    cdef _eastc.EastValue *c_val
    cdef _eastc.EastValue *existing
    cdef _eastc.EastValue *combined
    cdef _eastc.EastValue *cargs[2]
    cdef _eastc.EastValue *fn_val = <_eastc.EastValue*>combine_fn_ptr
    cdef _eastc.EvalResult r
    cdef Py_ssize_t i, n

    if c_backed:
        n = n_c
    else:
        n = len(keys)
        if len(values) != n:
            raise ValueError(f"update_many: {n} keys but {len(values)} values")
    has_combine = combine_fn_ptr != 0 or combine_py is not None

    for i in range(n):
        if c_backed:
            # east_array_get borrows; retain so the unconditional release at the
            # end of the loop body stays balanced, exactly as it is for the
            # owned values py_value_to_c returns on the python path.
            c_key = _eastc.east_array_get(k_arr, <size_t>i)
            _eastc.east_value_retain(c_key)
            c_val = _eastc.east_array_get(v_arr, <size_t>i)
            _eastc.east_value_retain(c_val)
        else:
            c_key = py_value_to_c(keys[i], kt)
            try:
                c_val = py_value_to_c(values[i], vt)
            except BaseException:
                _eastc.east_value_release(c_key)
                raise
        try:
            existing = _eastc.east_dict_get(d, c_key) if has_combine else NULL
            if existing != NULL:
                if combine_fn_ptr != 0:
                    cargs[0] = existing
                    cargs[1] = c_val
                    r = _eastc.east_call(fn_val.data.function.compiled, cargs, 2)
                    if r.status != _eastc.EVAL_OK and r.status != _eastc.EVAL_RETURN:
                        msg = "update_many combine failed"
                        if r.error_message != NULL:
                            msg = message_text(r.error_message)
                        if r.value != NULL:
                            _eastc.east_value_release(r.value)
                        _eastc.eval_result_free(&r)
                        raise RuntimeError(msg)
                    combined = r.value
                    _eastc.east_dict_set(d, c_key, combined)
                    _eastc.east_value_release(combined)
                else:
                    # A python combine needs python values on both sides. On the
                    # C-backed path the incoming one is unboxed here, for this
                    # colliding key only — not for the whole batch.
                    incoming = (c_value_to_py(c_val, vt) if c_backed
                                else values[i])
                    py_combined = combine_py(c_value_to_py(existing, vt), incoming)
                    combined = py_value_to_c(py_combined, vt)
                    _eastc.east_dict_set(d, c_key, combined)
                    _eastc.east_value_release(combined)
            else:
                _eastc.east_dict_set(d, c_key, c_val)
            check_memory()
        finally:
            _eastc.east_value_release(c_val)
            _eastc.east_value_release(c_key)
