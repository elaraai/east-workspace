# cython: boundscheck=False, wraparound=False, cdivision=True
# cython: language_level=3
# eastc: true
#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Beast v2 encode/decode via east-c.

All beast2 serialization goes through east-c. No Python fallback.
"""

from libc.stdint cimport int32_t, uint8_t, uintptr_t
from libc.stddef cimport size_t
from libc.stdlib cimport free, malloc
from libc.string cimport memset
from cpython.ref cimport PyObject, Py_INCREF, Py_XDECREF

from east cimport _eastc
from east._eastc_bridge cimport py_type_to_c, c_value_to_py, py_value_to_c, _c_type_tag_to_py_type
from east._eastc_bridge cimport check_memory, message_text, take_message, well_formed


# ─── East-c runtime initialization ────────────────────────────────────────
# East-c's beast2 decoder for function values needs builtins and platform
# registries to be set up (used by east_ir_from_value and EastCompiledFn).

cdef bint _eastc_initialized = False
cdef _eastc.BuiltinRegistry* _builtins = NULL
cdef _eastc.PlatformRegistry* _platform = NULL

cdef void _ensure_eastc_runtime():
    global _eastc_initialized, _builtins, _platform
    if _eastc_initialized:
        return
    _builtins = _eastc.builtin_registry_new()
    _eastc.east_register_all_builtins(_builtins)
    _platform = _eastc.platform_registry_new()
    _eastc.east_set_thread_context(_platform, _builtins)
    _eastc.east_type_of_type_init()
    _eastc_initialized = True


cdef object _consume_eastc_error(str fallback, object exc_type=RuntimeError):
    """Drain east-c's error slot and raise. Always consuming the slot matters:
    a stale message would make the next encode's own error check misfire."""
    raise exc_type(take_message(_eastc.east_builtin_get_error(), fallback))


# ─── Headerless ───────────────────────────────────────────────────────────

cpdef bytes _encode_beast2(object py_type, object value):
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef _eastc.ByteBuffer* buf

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    buf = _eastc.east_beast2_encode(c_val, c_type)
    _eastc.east_value_release(c_val)

    if buf == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("east-c beast2 encode returned NULL")

    cdef bytes result = buf.data[:buf.len]
    _eastc.byte_buffer_free(buf)
    _eastc.east_type_release(c_type)
    return result


cdef bytes _EMPTY = b""


cpdef object _decode_beast2(object py_type, object data):
    # Any C-contiguous buffer decodes zero-copy — bytes, bytearray, memoryview,
    # an mmap of a large file. Coerce the view BEFORE taking the type so a
    # non-buffer input cannot leak the retained type.
    cdef const uint8_t[::1] view = data
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    # len 0 must still hand east-c a non-NULL pointer so its too-short error
    # fires rather than the NULL-argument one.
    cdef const uint8_t* data_ptr = <const uint8_t*>_EMPTY
    cdef size_t data_len = <size_t>view.shape[0]
    if data_len > 0:
        data_ptr = &view[0]

    cdef _eastc.EastValue* c_val = _eastc.east_beast2_decode(data_ptr, data_len, c_type)
    if c_val == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("beast2 decode failed in east-c", ValueError)

    try:
        result = c_value_to_py(c_val, c_type)
    finally:
        _eastc.east_value_release(c_val)
        _eastc.east_type_release(c_type)

    return result


# ─── With header ──────────────────────────────────────────────────────────

cpdef bytes _encode_beast2_full(object py_type, object value):
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef _eastc.ByteBuffer* buf

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    buf = _eastc.east_beast2_encode_full(c_val, c_type)
    _eastc.east_value_release(c_val)

    if buf == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("east-c beast2 encode_full returned NULL")

    cdef bytes result = buf.data[:buf.len]
    _eastc.byte_buffer_free(buf)
    _eastc.east_type_release(c_type)
    return result


cpdef bytes _encode_beast2_v4(object py_type, object value):
    """Pin the legacy v4 container. Same shape as _encode_beast2_full, which
    writes whatever the current default is (v5 since #416)."""
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef _eastc.ByteBuffer* buf

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    buf = _eastc.east_beast2_encode_v4(c_val, c_type)
    _eastc.east_value_release(c_val)

    if buf == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("east-c beast2 v4 encode returned NULL")

    cdef bytes result = buf.data[:buf.len]
    _eastc.byte_buffer_free(buf)
    _eastc.east_type_release(c_type)
    return result


cpdef object _decode_beast2_full(object py_type, object data):
    # Same buffer contract as _decode_beast2: borrow any C-contiguous buffer,
    # so full decodes of mmap-backed files never copy the blob into RAM.
    cdef const uint8_t[::1] view = data
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef const uint8_t* data_ptr = <const uint8_t*>_EMPTY
    cdef size_t data_len = <size_t>view.shape[0]
    if data_len > 0:
        data_ptr = &view[0]

    cdef _eastc.EastValue* c_val = _eastc.east_beast2_decode_full(data_ptr, data_len, c_type)
    if c_val == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("beast2 full decode failed in east-c", ValueError)

    try:
        result = c_value_to_py(c_val, c_type)
    finally:
        _eastc.east_value_release(c_val)
        _eastc.east_type_release(c_type)

    return result


# ─── Public API ───────────────────────────────────────────────────────────

def encode_beast2_for(type_val):
    """Create encoder for headerless beast2 format."""
    def encode(value):
        return _encode_beast2(type_val, value)
    return encode


def decode_beast2_for(type_val, options=None):
    """Create decoder for headerless beast2 format."""
    def decode(data):
        return _decode_beast2(type_val, data)
    return decode


def encode_beast2_with_header_for(type_val, *, version=None):
    """Create encoder for beast2-full format (magic + type schema + value).

    ``version`` pins the container: ``5`` (the default — the segment-terminated
    record stream) or ``4`` (the legacy globally-sectioned container, for a
    reader that predates v5). Leave it unset to follow the runtime default,
    which is what TypeScript's ``encodeBeast2For(type)`` and the East builtin
    ``Blob.encodeBeast(value, 'v2')`` do. Decoding never needs a version —
    every entry point dispatches on the blob's magic.
    """
    if version is None:
        def encode(value):
            return _encode_beast2_full(type_val, value)
        return encode
    if version == 4:
        def encode(value):
            return _encode_beast2_v4(type_val, value)
        return encode
    if version == 5:
        def encode(value):
            return _encode_beast2_v5(type_val, value, "deflate", False)
        return encode
    raise ValueError(f"beast2: unsupported container version {version!r} (expected 4 or 5)")


def decode_beast2_with_header_for(type_val, options=None):
    """Create decoder for beast2-full format (magic + type schema + value)."""
    def decode(data):
        return _decode_beast2_full(type_val, data)
    return decode


# ─── v5: column projection (issue #599) ───────────────────────────────────


class Beast2ProjectionAlias(ValueError):
    """A projected segment decode hit a container aliased across the
    projection boundary — the caller retries that segment whole."""


cdef object _consume_projection_error(str fallback):
    """Drain east-c's error slot, distinguishing the alias fallback signal
    from real errors."""
    msg = take_message(_eastc.east_builtin_get_error(), fallback)
    if "projection alias" in msg:
        raise Beast2ProjectionAlias(msg)
    raise ValueError(msg)


cdef class _Beast2Projection:
    """A validated column-projection plan: wire type in, subset type out.

    Built once per operation (or per file, for the explicit ``project=``
    form) and passed to the projected read entry points. Validation failures
    raise ``ValueError`` with east-c's message naming the offending field
    and the wire type's fields.
    """

    cdef _eastc.Beast2Projection* _pr
    cdef _eastc.EastType* _wire
    cdef _eastc.EastType* _proj
    cdef readonly object projected_type

    def __cinit__(self, object wire_py_type, object proj_py_type):
        _ensure_eastc_runtime()
        self._wire = py_type_to_c(wire_py_type)
        try:
            self._proj = py_type_to_c(proj_py_type)
        except BaseException:
            _eastc.east_type_release(self._wire)
            self._wire = NULL
            raise
        self._pr = _eastc.east_beast2_projection_new(self._wire, self._proj)
        if self._pr == NULL:
            _eastc.east_type_release(self._wire)
            _eastc.east_type_release(self._proj)
            self._wire = NULL
            self._proj = NULL
            _consume_eastc_error("beast2 v5 projection validation failed", ValueError)
        self.projected_type = proj_py_type

    def is_identity(self):
        """Whether the plan is a no-op (subset deep-equals the wire type)."""
        return _eastc.east_beast2_projection_is_identity(self._pr) != 0

    def __dealloc__(self):
        if self._pr != NULL:
            _eastc.east_beast2_projection_free(self._pr)
        if self._wire != NULL:
            _eastc.east_type_release(self._wire)
        if self._proj != NULL:
            _eastc.east_type_release(self._proj)


# ─── v5: segment-terminated record stream (issue #416) ────────────────────

cdef int32_t _codec_id(object codec) except -1:
    if codec == "none":
        return 0
    if codec == "deflate":
        return 1
    raise ValueError(f"beast2 v5 codec must be 'none' or 'deflate', not {codec!r}")


cpdef bytes _encode_beast2_v5(object py_type, object value, object codec, bint with_index):
    _ensure_eastc_runtime()
    cdef int32_t codec_id = _codec_id(codec)
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef _eastc.ByteBuffer* buf

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    buf = _eastc.east_beast2_encode_v5(c_val, c_type, codec_id, with_index)
    _eastc.east_value_release(c_val)

    if buf == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("east-c beast2 v5 encode returned NULL")

    cdef bytes result = buf.data[:buf.len]
    _eastc.byte_buffer_free(buf)
    _eastc.east_type_release(c_type)
    return result


cpdef bytes _encode_beast2_paged(object py_type, object value, object codec):
    """One collection value as a segmented, self-contained, indexed v5 blob
    cut by the content-defined rule — east-c's writer, so the bytes are the
    ones every runtime writes for the value."""
    _ensure_eastc_runtime()
    cdef int32_t codec_id = _codec_id(codec)
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef _eastc.ByteBuffer* buf

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    buf = _eastc.east_beast2_encode_paged(c_val, c_type, codec_id)
    _eastc.east_value_release(c_val)
    if buf == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("east-c beast2 paged encode returned NULL")

    cdef bytes result = buf.data[:buf.len]
    _eastc.byte_buffer_free(buf)
    _eastc.east_type_release(c_type)
    return result


cpdef bytes _encode_beast2_fence(object py_type, object value):
    """The canonical bare encoding of one value — a segment's fence, and what
    the boundary rule hashes. east-c's own encoder, so the bytes are the ones
    every runtime agrees on."""
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef _eastc.ByteBuffer* buf

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    buf = _eastc.east_beast2_encode_fence(c_val, c_type)
    _eastc.east_value_release(c_val)
    if buf == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("east-c beast2 fence encode returned NULL")

    cdef bytes result = buf.data[:buf.len]
    _eastc.byte_buffer_free(buf)
    _eastc.east_type_release(c_type)
    return result


cpdef list _segment_starts(object py_type, object value):
    """The element indices at which a collection's segments begin under the
    cut rule, excluding 0 — the whole segmentation of one value in one east-c
    call."""
    _ensure_eastc_runtime()
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val
    cdef size_t* out = NULL
    cdef size_t cap = 0
    cdef size_t found = 0
    cdef size_t i

    try:
        c_val = py_value_to_c(value, c_type)
    except:
        _eastc.east_type_release(c_type)
        raise

    # A wide element can close a segment on its own, so every element but
    # the first may start one.
    cap = max(len(value), 1)
    out = <size_t*>malloc(cap * sizeof(size_t))
    if out == NULL:
        _eastc.east_value_release(c_val)
        _eastc.east_type_release(c_type)
        raise MemoryError("out of memory computing segment starts")

    found = _eastc.east_beast2_segment_starts(c_val, c_type, out, cap)
    _eastc.east_value_release(c_val)
    _eastc.east_type_release(c_type)
    if found == <size_t>-1:
        free(out)
        _consume_eastc_error("east-c segment-start computation failed")

    cdef list result = [out[i] for i in range(found)]
    free(out)
    return result


cpdef unsigned int _segment_boundary_hash(bytes data):
    """The cut rule's hash of an element's hashed bytes: a Set or Dict key's
    fence bytes, or an Array element's canonical bytes."""
    _ensure_eastc_runtime()
    if len(data) == 0:
        return _eastc.east_beast2_segment_boundary_hash(NULL, 0)
    cdef const uint8_t* p = <const uint8_t*><char*>data
    return _eastc.east_beast2_segment_boundary_hash(p, len(data))


cpdef bint _segment_is_boundary(unsigned int hash, size_t count, size_t nbytes):
    """The rule's hash test alone: whether an element hashing to ``hash``
    starts a segment after an open one of ``count`` elements and ``nbytes``
    logical bytes."""
    return _eastc.east_beast2_segment_is_boundary(hash, count, nbytes)


cpdef bint _starts_segment_after(size_t count, size_t nbytes, bytes hash_input):
    """The whole rule for every element but a collection's first: the bounds,
    then the hash test on ``hash_input``."""
    _ensure_eastc_runtime()
    if len(hash_input) == 0:
        return _eastc.east_beast2_starts_segment_after(count, nbytes, NULL, 0)
    cdef const uint8_t* p = <const uint8_t*><char*>hash_input
    return _eastc.east_beast2_starts_segment_after(count, nbytes, p, len(hash_input))


cpdef unsigned long long _fnv1a64(bytes data):
    """The 64-bit FNV-1a hash the boundary rule is built on."""
    _ensure_eastc_runtime()
    if len(data) == 0:
        return _eastc.east_beast2_fnv1a64(NULL, 0)
    cdef const uint8_t* p = <const uint8_t*><char*>data
    return _eastc.east_beast2_fnv1a64(p, len(data))


# ─── Segment manifests ────────────────────────────────────────────────────
#
# A collection held as standalone segment blobs and a manifest naming them: a
# manifest directory is the manifest's file and, in `<file>.segments/`, every
# object it names — the header and each segment — as `<sha256>.beast2`.
# east-c reads and writes them, so a directory written here is the one east-c
# and TypeScript write for the same value.


def _read_manifest(object data):
    """The manifest ``data`` holds, as a python value of the manifest struct,
    or None when it holds anything else. Raises ValueError with east-c's
    message when it is typed as a manifest and does not decode."""
    cdef const uint8_t[::1] view = data
    _ensure_eastc_runtime()
    cdef const uint8_t* ptr = <const uint8_t*>_EMPTY
    if view.shape[0] > 0:
        ptr = &view[0]
    cdef _eastc.EastValue* manifest = NULL
    cdef int found = _eastc.east_beast2_read_manifest(ptr, <size_t>view.shape[0], &manifest)
    if found == -1:
        _consume_eastc_error("beast2 v5: the manifest does not decode", ValueError)
    if found == 0:
        return None
    try:
        return c_value_to_py(manifest, _eastc.east_beast2_manifest_type())
    finally:
        _eastc.east_value_release(manifest)


def _decode_manifest_dir(object py_type, object path):
    """The whole collection the manifest directory at ``path`` holds, decoded
    segment by segment — the value its spliced blob decodes to. With
    ``py_type`` None it decodes as the type the manifest records; a type
    given must be that one. Raises ValueError when ``path`` holds no
    manifest, the types differ, or a segment is missing or malformed."""
    _ensure_eastc_runtime()
    with open(path, "rb") as f:
        data = f.read()
    cdef const uint8_t[::1] view = data
    cdef const uint8_t* ptr = <const uint8_t*>_EMPTY
    if view.shape[0] > 0:
        ptr = &view[0]
    cdef _eastc.EastValue* manifest = NULL
    cdef int found = _eastc.east_beast2_read_manifest(ptr, <size_t>view.shape[0], &manifest)
    if found == -1:
        _consume_eastc_error("beast2 v5: the manifest does not decode", ValueError)
    if found == 0:
        raise ValueError(f"beast2 v5: {path} does not hold a manifest")
    cdef _eastc.EastType* wire = _eastc.east_type_from_value(
        _eastc.east_struct_get_field_idx(manifest, 2))
    cdef _eastc.EastType* declared = NULL
    cdef _eastc.EastValue* value = NULL
    cdef bytes c_path
    try:
        if wire == NULL:
            raise ValueError(f"beast2 v5: the manifest at {path} records no type this build reads")
        if py_type is not None:
            declared = py_type_to_c(py_type)
            if not _eastc.east_type_equal(declared, wire):
                from east.serialization.east_printer import print_type
                raise ValueError(
                    "beast2 v5: declared type does not match the manifest — declared "
                    f"{print_type(py_type)}, the manifest carries "
                    f"{print_type(_c_type_tag_to_py_type(wire))}")
        c_path = _c_path(path)
        value = _eastc.east_beast2_decode_manifest_dir(<const char*>c_path, manifest, wire, False)
        if value == NULL:
            _consume_eastc_error("beast2 v5: the manifest directory does not decode", ValueError)
        return c_value_to_py(value, wire)
    finally:
        if value != NULL:
            _eastc.east_value_release(value)
        _eastc.east_value_release(manifest)
        if declared != NULL:
            _eastc.east_type_release(declared)
        if wire != NULL:
            _eastc.east_type_release(wire)


cdef class _Beast2ManifestWriterCore:
    """Owner of one east-c manifest writer over a directory: the manifest at
    ``path``, every object in ``<path>.segments/``. Elements go in as
    :class:`_Beast2ElementWriterCore` takes them."""

    cdef _eastc.Beast2ManifestWriter* _w
    cdef _eastc.EastType* _type

    def __cinit__(self, object py_type, object path, object codec):
        _ensure_eastc_runtime()
        cdef int32_t codec_id = _codec_id(codec)
        cdef bytes c_path = _c_path(path)
        self._type = py_type_to_c(py_type)
        self._w = _eastc.east_beast2_manifest_writer_new_dir(self._type, codec_id,
                                                             <const char*>c_path)
        if self._w == NULL:
            _eastc.east_type_release(self._type)
            self._type = NULL
            _consume_eastc_error("east-c beast2 manifest writer construction failed")

    def add(self, object element):
        """Add one element — for a Dict, a ``(key, value)`` pair."""
        cdef _eastc.EastValue* c_head
        cdef _eastc.EastValue* c_value
        cdef bint ok
        if self._type.kind == _eastc.EAST_TYPE_DICT:
            key, value = element
            c_head = py_value_to_c(key, self._type.data.dict.key)
            try:
                c_value = py_value_to_c(value, self._type.data.dict.value)
            except BaseException:
                _eastc.east_value_release(c_head)
                raise
            ok = _eastc.east_beast2_manifest_writer_add_pair(self._w, c_head, c_value)
            _eastc.east_value_release(c_value)
        else:
            c_head = py_value_to_c(element, self._type.data.element)
            ok = _eastc.east_beast2_manifest_writer_add(self._w, c_head)
        _eastc.east_value_release(c_head)
        if not ok:
            _consume_eastc_error("east-c beast2 manifest writer add failed")

    def add_all(self, object batch):
        """Add every element of ``batch``, a value of the collection type, in
        its order — one conversion and a loop in C."""
        cdef _eastc.EastValue* c_val = py_value_to_c(batch, self._type)
        cdef bint ok = self._add_each(c_val)
        _eastc.east_value_release(c_val)
        if not ok:
            _consume_eastc_error("east-c beast2 manifest writer add failed")

    cdef bint _add_each(self, _eastc.EastValue* batch) noexcept:
        cdef size_t i
        if self._type.kind == _eastc.EAST_TYPE_ARRAY:
            for i in range(_eastc.east_array_len(batch)):
                if not _eastc.east_beast2_manifest_writer_add(self._w, _eastc.east_array_get(batch, i)):
                    return False
        elif self._type.kind == _eastc.EAST_TYPE_SET:
            for i in range(_eastc.east_set_len(batch)):
                if not _eastc.east_beast2_manifest_writer_add(self._w, _eastc.east_set_at(batch, i)):
                    return False
        else:
            for i in range(_eastc.east_dict_len(batch)):
                if not _eastc.east_beast2_manifest_writer_add_pair(
                        self._w, _eastc.east_dict_key_at(batch, i), _eastc.east_dict_val_at(batch, i)):
                    return False
        return True

    def finish(self):
        """Write the open segment, then the manifest. A finish that fails
        writes no manifest."""
        if not _eastc.east_beast2_manifest_writer_finish(self._w):
            _consume_eastc_error("east-c beast2 manifest writer finish failed")

    def segments(self):
        """Segments written so far; the open one is not counted."""
        return _eastc.east_beast2_manifest_writer_segments(self._w)

    def __dealloc__(self):
        if self._w != NULL:
            _eastc.east_beast2_manifest_writer_free(self._w)
        if self._type != NULL:
            _eastc.east_type_release(self._type)


cdef class _Beast2WriterCore:
    """Thin wrapper over east-c's streaming v5 writer. The Python-facing
    Beast2Writer in east.serialization.beast2 owns the output stream and
    drains pending bytes after every operation."""

    cdef _eastc.Beast2StreamWriter* _w
    cdef _eastc.EastType* _type

    def __cinit__(self, object py_type, object codec, bint self_contained, bint with_index):
        _ensure_eastc_runtime()
        cdef int32_t codec_id = _codec_id(codec)
        self._type = py_type_to_c(py_type)
        self._w = _eastc.east_beast2_writer_new(self._type, codec_id, self_contained, with_index)
        if self._w == NULL:
            _eastc.east_type_release(self._type)
            self._type = NULL
            _consume_eastc_error("east-c beast2 v5 writer construction failed")

    def write(self, object batch):
        cdef _eastc.EastValue* c_val = py_value_to_c(batch, self._type)
        cdef bint ok = _eastc.east_beast2_writer_write(self._w, c_val)
        _eastc.east_value_release(c_val)
        if not ok:
            _consume_eastc_error("east-c beast2 v5 writer write failed")

    def take(self):
        cdef _eastc.ByteBuffer* buf = _eastc.east_beast2_writer_take(self._w)
        if buf == NULL:
            check_memory()
            return b""
        cdef bytes result = buf.data[:buf.len]
        _eastc.byte_buffer_free(buf)
        return result

    def finish(self):
        if not _eastc.east_beast2_writer_finish(self._w):
            _consume_eastc_error("east-c beast2 v5 writer finish failed")

    def set_parallel(self, bint parallel):
        """Deflate frames on worker threads (issue #763). Before the second
        segment only; the bytes are the inline writer's either way."""
        _eastc.east_beast2_writer_set_parallel(self._w, parallel)

    def __dealloc__(self):
        if self._w != NULL:
            _eastc.east_beast2_writer_free(self._w)
        if self._type != NULL:
            _eastc.east_type_release(self._type)


cdef class _Beast2ElementWriterCore:
    """Thin wrapper over east-c's canonical element writer. The Python-facing
    Beast2ElementWriter in east.serialization.beast2 owns the output stream
    and drains pending bytes after every operation."""

    cdef _eastc.Beast2ElementWriter* _w
    cdef _eastc.EastType* _type

    def __cinit__(self, object py_type, object codec):
        _ensure_eastc_runtime()
        cdef int32_t codec_id = _codec_id(codec)
        self._type = py_type_to_c(py_type)
        self._w = _eastc.east_beast2_element_writer_new(self._type, codec_id)
        if self._w == NULL:
            _eastc.east_type_release(self._type)
            self._type = NULL
            _consume_eastc_error("east-c beast2 element writer construction failed")

    def add(self, object element):
        """Add one element — for a Dict, a ``(key, value)`` pair."""
        cdef _eastc.EastValue* c_head
        cdef _eastc.EastValue* c_value
        cdef bint ok
        if self._type.kind == _eastc.EAST_TYPE_DICT:
            key, value = element
            c_head = py_value_to_c(key, self._type.data.dict.key)
            try:
                c_value = py_value_to_c(value, self._type.data.dict.value)
            except BaseException:
                _eastc.east_value_release(c_head)
                raise
            ok = _eastc.east_beast2_element_writer_add_pair(self._w, c_head, c_value)
            _eastc.east_value_release(c_value)
        else:
            c_head = py_value_to_c(element, self._type.data.element)
            ok = _eastc.east_beast2_element_writer_add(self._w, c_head)
        _eastc.east_value_release(c_head)
        if not ok:
            _consume_eastc_error("east-c beast2 element writer add failed")

    def add_all(self, object batch):
        """Add every element of ``batch``, a value of the collection type, in
        its order — one conversion and a loop in C, however many elements."""
        cdef _eastc.EastValue* c_val = py_value_to_c(batch, self._type)
        cdef bint ok = self._add_each(c_val)
        _eastc.east_value_release(c_val)
        if not ok:
            _consume_eastc_error("east-c beast2 element writer add failed")

    cdef bint _add_each(self, _eastc.EastValue* batch) noexcept:
        cdef size_t i
        if self._type.kind == _eastc.EAST_TYPE_ARRAY:
            for i in range(_eastc.east_array_len(batch)):
                if not _eastc.east_beast2_element_writer_add(self._w, _eastc.east_array_get(batch, i)):
                    return False
        elif self._type.kind == _eastc.EAST_TYPE_SET:
            for i in range(_eastc.east_set_len(batch)):
                if not _eastc.east_beast2_element_writer_add(self._w, _eastc.east_set_at(batch, i)):
                    return False
        else:
            for i in range(_eastc.east_dict_len(batch)):
                if not _eastc.east_beast2_element_writer_add_pair(
                        self._w, _eastc.east_dict_key_at(batch, i), _eastc.east_dict_val_at(batch, i)):
                    return False
        return True

    def take(self):
        cdef _eastc.ByteBuffer* buf = _eastc.east_beast2_element_writer_take(self._w)
        if buf == NULL:
            check_memory()
            return b""
        cdef bytes result = buf.data[:buf.len]
        _eastc.byte_buffer_free(buf)
        return result

    def finish(self):
        if not _eastc.east_beast2_element_writer_finish(self._w):
            _consume_eastc_error("east-c beast2 element writer finish failed")

    def set_parallel(self, bint parallel):
        """Deflate frames on worker threads (issue #763); where the segments
        fall never depends on it."""
        _eastc.east_beast2_element_writer_set_parallel(self._w, parallel)

    def segments(self):
        """Segments closed so far; the open one is not counted."""
        return _eastc.east_beast2_element_writer_segments(self._w)

    def __dealloc__(self):
        if self._w != NULL:
            _eastc.east_beast2_element_writer_free(self._w)
        if self._type != NULL:
            _eastc.east_type_release(self._type)


# ─── Sorted runs ──────────────────────────────────────────────────────────
#
# east-c's run sorter, so the runs are the bytes east-c and TypeScript write
# for the same elements. Its sink calls back into python for each run:
# ``open_run(run)`` returns an object with ``write(bytes)`` and ``close()``.
# An exception raised there is kept, the C call fails, and the method that
# made it raises the exception in place of east-c's message.


cdef _eastc.cbool _run_sink_open(void* ctx, size_t run) noexcept with gil:
    cdef _Beast2RunSorterCore core = <_Beast2RunSorterCore>ctx
    try:
        core._sink = core._open_run(run)
        return True
    except BaseException as exc:
        return core._keep(exc)


cdef _eastc.cbool _run_sink_write(void* ctx, const uint8_t* data, size_t length) noexcept with gil:
    cdef _Beast2RunSorterCore core = <_Beast2RunSorterCore>ctx
    try:
        core._sink.write((<const char*>data)[:length])
        return True
    except BaseException as exc:
        return core._keep(exc)


cdef _eastc.cbool _run_sink_close(void* ctx) noexcept with gil:
    cdef _Beast2RunSorterCore core = <_Beast2RunSorterCore>ctx
    try:
        sink, core._sink = core._sink, None
        sink.close()
        return True
    except BaseException as exc:
        return core._keep(exc)


cdef class _Beast2RunSorterCore:
    """Owner of one east-c run sorter. ``open_run(run)`` returns the sink for
    run ``run``; ``merge`` is a compiled ``(K, V, V) -> V`` East function
    (Dict roots) and ``union_mode`` keeps a Set element added again once.
    Raises TypeError with east-c's message for a root other than a Set or
    Dict, or a fold that does not fit it."""

    cdef _eastc.Beast2RunSorter* _s
    cdef _eastc.EastType* _type
    cdef object _open_run
    cdef object _sink     # the open run's
    cdef object _pending  # what a sink raised, for the call that ran it
    cdef object _merge    # borrowed by the sorter for its lifetime

    def __cinit__(self, object py_type, object open_run, object codec, object merge=None,
                  bint union_mode=False):
        _ensure_eastc_runtime()
        cdef int32_t codec_id = _codec_id(codec)
        cdef _eastc.EastCompiledFn* merge_fn = NULL
        if merge is not None:
            merge_fn = <_eastc.EastCompiledFn*><uintptr_t>merge._eastc_handle._compiled
        self._open_run = open_run
        self._merge = merge
        self._type = py_type_to_c(py_type)
        cdef _eastc.Beast2RunSink sink
        sink.ctx = <void*>self
        sink.open = _run_sink_open
        sink.write = _run_sink_write
        sink.close = _run_sink_close
        self._s = _eastc.east_beast2_run_sorter_new(self._type, codec_id, &sink, merge_fn,
                                                     union_mode)
        if self._s == NULL:
            _eastc.east_type_release(self._type)
            self._type = NULL
            _consume_eastc_error("east-c beast2 run sorter construction failed", TypeError)

    cdef bint _keep(self, object exc):
        self._pending = exc
        _eastc.east_builtin_error(b"beast2 v5: the run sink failed")
        return False

    cdef _raise_failure(self, str fallback):
        exc = self._pending
        if exc is not None:
            self._pending = None
            take_message(_eastc.east_builtin_get_error(), "")
            raise exc
        _consume_eastc_error(fallback)

    def add(self, object element):
        """Add one element — for a Dict, a ``(key, value)`` pair."""
        cdef _eastc.EastValue* c_head
        cdef _eastc.EastValue* c_value
        cdef bint ok
        if self._type.kind == _eastc.EAST_TYPE_DICT:
            key, value = element
            c_head = py_value_to_c(key, self._type.data.dict.key)
            try:
                c_value = py_value_to_c(value, self._type.data.dict.value)
            except BaseException:
                _eastc.east_value_release(c_head)
                raise
            ok = _eastc.east_beast2_run_sorter_add_pair(self._s, c_head, c_value)
            _eastc.east_value_release(c_value)
        else:
            c_head = py_value_to_c(element, self._type.data.element)
            ok = _eastc.east_beast2_run_sorter_add(self._s, c_head)
        _eastc.east_value_release(c_head)
        if not ok:
            self._raise_failure("east-c beast2 run sorter add failed")

    def finish(self):
        if not _eastc.east_beast2_run_sorter_finish(self._s):
            self._raise_failure("east-c beast2 run sorter finish failed")

    def runs(self):
        """Runs begun so far; what is held for the open one begins none until
        a cap or :meth:`finish` writes it."""
        return _eastc.east_beast2_run_sorter_runs(self._s)

    def set_parallel(self, bint parallel):
        """Deflate every run's frames on worker threads; the bytes are the
        inline writer's either way."""
        _eastc.east_beast2_run_sorter_set_parallel(self._s, parallel)

    def __dealloc__(self):
        if self._s != NULL:
            _eastc.east_beast2_run_sorter_free(self._s)
        if self._type != NULL:
            _eastc.east_type_release(self._type)


cdef class _Beast2ReaderCore:
    """Thin wrapper over east-c's sequential v5 segment reader. Holds a
    contiguous view of the source bytes for the reader's whole lifetime
    (the C reader borrows the buffer). An optional column projection (#599)
    narrows every decoded segment; the reader keeps it alive."""

    cdef _eastc.Beast2SegmentReader* _r
    cdef _eastc.EastType* _type
    cdef const uint8_t[::1] _view
    cdef object _projection
    cdef _eastc.EastType* _out_type  # borrowed from _type or the projection

    def __cinit__(self, object py_type, object data, object projection=None):
        _ensure_eastc_runtime()
        self._view = data
        self._type = py_type_to_c(py_type)
        cdef const uint8_t* ptr = NULL
        if self._view.shape[0] > 0:
            ptr = &self._view[0]
        self._r = _eastc.east_beast2_reader_new(ptr, <size_t>self._view.shape[0], self._type)
        if self._r == NULL:
            _eastc.east_type_release(self._type)
            self._type = NULL
            _consume_eastc_error("east-c beast2 v5 reader construction failed")
        self._out_type = self._type
        if projection is not None and not (<_Beast2Projection>projection).is_identity():
            self._projection = projection
            _eastc.east_beast2_reader_set_projection(
                self._r, (<_Beast2Projection>projection)._pr)
            self._out_type = (<_Beast2Projection>projection)._proj

    def next(self):
        """Decode the next segment, or return None at the terminator."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_reader_next(self._r)
        if c_val == NULL:
            if _eastc.east_beast2_reader_done(self._r):
                return None
            _consume_eastc_error("east-c beast2 v5 reader failed")
        try:
            return c_value_to_py(c_val, self._out_type)
        finally:
            _eastc.east_value_release(c_val)

    def counts(self):
        """Return (segment_count, element_count) from the index, or None."""
        cdef size_t segs = 0
        cdef size_t elems = 0
        if not _eastc.east_beast2_reader_counts(self._r, &segs, &elems):
            return None
        return (segs, elems)

    def __dealloc__(self):
        if self._r != NULL:
            _eastc.east_beast2_reader_free(self._r)
        if self._type != NULL:
            _eastc.east_type_release(self._type)


# ─── A key range of an open collection (issue #1616) ──────────────────────
#
# One end of a range as east-c takes it: the bound's value, its type — a
# leading part of the key — and whether the end is the first key past the
# bound, as a prefix's upper end is, or the first at or past it. From python
# an end is ``None``, left open, or ``(value, type, past)``.

cdef struct _RangeEnd:
    _eastc.EastValue* value
    _eastc.EastType* type
    bint past


cdef int _range_end(object end, _RangeEnd* out) except -1:
    out.value = NULL
    out.type = NULL
    out.past = False
    if end is None:
        return 0
    value, py_type, past = end
    out.type = py_type_to_c(py_type)
    try:
        out.value = py_value_to_c(value, out.type)
    except BaseException:
        _eastc.east_type_release(out.type)
        out.type = NULL
        raise
    out.past = past
    return 0


cdef void _range_end_free(_RangeEnd* end) noexcept:
    if end.value != NULL:
        _eastc.east_value_release(end.value)
    if end.type != NULL:
        _eastc.east_type_release(end.type)
    end.value = NULL
    end.type = NULL


def _paged_range_view(uintptr_t source_ptr, object py_type, object from_end, object to_end):
    """A read-only range of a lazily opened Set or Dict, as a collection that
    still reads from its pager (#1616, D6): east-c's view of the paged value
    at ``source_ptr``, branded frozen as it is made, so it refuses a change
    and its own rows decode frozen. Making it reads nothing; its size places
    its two ends, a keyed read tests its bounds first, and iterating it reads
    its segments, each once. The view holds its source, so the bytes it reads
    outlive every other holder of them. ``py_type`` is the collection's type.

    Returns None when the value at ``source_ptr`` no longer reads from its
    pager — it has been decoded whole — so the caller reads the rows another
    way. Raises RuntimeError with east-c's message when the range cannot be
    made."""
    _ensure_eastc_runtime()
    cdef _eastc.EastValue* source = <_eastc.EastValue*>source_ptr
    if source == NULL or source.kind != _eastc.EAST_VAL_PAGED \
            or source.data.paged.hydrated != NULL:
        return None
    cdef _RangeEnd f
    cdef _RangeEnd t
    cdef _eastc.EastValue* view
    cdef _eastc.EastType* c_type
    _range_end(from_end, &f)
    try:
        _range_end(to_end, &t)
    except BaseException:
        _range_end_free(&f)
        raise
    view = _eastc.east_beast2_open_paged_range(source, f.value, f.type, f.past,
                                               t.value, t.type, t.past)
    _range_end_free(&f)
    _range_end_free(&t)
    if view == NULL:
        _consume_eastc_error("east-c beast2 v5 key range failed")
    _eastc.east_value_set_frozen(view)
    try:
        c_type = py_type_to_c(py_type)
    except BaseException:
        _eastc.east_value_release(view)
        raise
    try:
        return c_value_to_py(view, c_type)
    finally:
        _eastc.east_value_release(view)
        _eastc.east_type_release(c_type)


cdef class _Beast2PagesCore:
    """Thin wrapper over east-c's v5 paging reader. Holds a contiguous view of
    the source bytes for the pages object's whole lifetime — the C pager
    borrows the buffer and every segment() call reads from it, so the view
    must live on the extension type, never as a local."""

    cdef _eastc.Beast2Pages* _p
    cdef _eastc.EastType* _type
    cdef const uint8_t[::1] _view
    cdef object _projection
    cdef _eastc.EastType* _out_type  # borrowed from _type or the projection

    def __cinit__(self, object py_type, object data):
        _ensure_eastc_runtime()
        self._view = data
        self._type = py_type_to_c(py_type)
        cdef const uint8_t* ptr = NULL
        if self._view.shape[0] > 0:
            ptr = &self._view[0]
        self._p = _eastc.east_beast2_pages_new(ptr, <size_t>self._view.shape[0], self._type)
        if self._p == NULL:
            _eastc.east_type_release(self._type)
            self._type = NULL
            _consume_eastc_error("east-c beast2 v5 pages construction failed")
        self._out_type = self._type

    def set_projection(self, object projection):
        """Install an open-time column projection (#599): every pager read —
        segments, elements, keyed gets, the shared cache — serves the subset
        shape from now on. Pass None to clear."""
        if projection is None or (<_Beast2Projection>projection).is_identity():
            self._projection = None
            _eastc.east_beast2_pages_set_projection(self._p, NULL)
            self._out_type = self._type
            return
        self._projection = projection
        _eastc.east_beast2_pages_set_projection(
            self._p, (<_Beast2Projection>projection)._pr)
        self._out_type = (<_Beast2Projection>projection)._proj

    def segment_count(self):
        return _eastc.east_beast2_pages_segment_count(self._p)

    def element_count(self):
        return _eastc.east_beast2_pages_element_count(self._p)

    def self_contained(self):
        return _eastc.east_beast2_pages_self_contained(self._p) != 0

    def counts(self):
        """Per-segment element (pair) counts, in segment order."""
        cdef size_t n = 0
        cdef const size_t* c = _eastc.east_beast2_pages_counts(self._p, &n)
        if c == NULL:
            return ()
        return tuple([c[k] for k in range(n)])

    def segment(self, object i):
        """Seek to and decode exactly one segment."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_pages_segment(self._p, <size_t>i)
        if c_val == NULL:
            _consume_eastc_error("east-c beast2 v5 pages segment failed")
        try:
            return c_value_to_py(c_val, self._out_type)
        finally:
            _eastc.east_value_release(c_val)

    def segment_projected(self, object i, object projection):
        """Segment ``i`` decoded through a per-operation column projection
        (#599) — a fresh decode that never touches the pager's shared cache.
        Raises :class:`Beast2ProjectionAlias` when a shared container crosses
        the projection boundary (retry with :meth:`segment`)."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_pages_segment_projected(
            self._p, <size_t>i, (<_Beast2Projection>projection)._pr)
        if c_val == NULL:
            _consume_projection_error("east-c beast2 v5 projected segment failed")
        try:
            return c_value_to_py(c_val, (<_Beast2Projection>projection)._proj)
        finally:
            _eastc.east_value_release(c_val)

    def segment_disjoint_projected(self, object i, object projection):
        """The disjointness-checked sibling of :meth:`segment_projected` for
        Set/Dict roots — fences verify on whole keys, the decode is narrow
        and uncached."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_pages_segment_disjoint_projected(
            self._p, <size_t>i, (<_Beast2Projection>projection)._pr)
        if c_val == NULL:
            _consume_projection_error("east-c beast2 v5 projected disjoint segment failed")
        try:
            return c_value_to_py(c_val, (<_Beast2Projection>projection)._proj)
        finally:
            _eastc.east_value_release(c_val)

    def element(self, object row):
        """Decode the one element at `row` (Array roots only)."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_pages_element(self._p, <size_t>row)
        if c_val == NULL:
            _consume_eastc_error("east-c beast2 v5 pages element failed")
        try:
            return c_value_to_py(c_val, self._out_type.data.element)
        finally:
            _eastc.east_value_release(c_val)

    def fence(self, object i):
        """Segment ``i``'s first element (Array/Set) or first key (Dict) — a
        bounded-inflate probe of the frame's prefix, cached C-side."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_pages_fence(self._p, <size_t>i)
        if c_val == NULL:
            _consume_eastc_error("east-c beast2 v5 pages fence failed")
        cdef _eastc.EastType* fence_t = self._type.data.element
        if self._type.kind == _eastc.EAST_TYPE_DICT:
            fence_t = self._type.data.dict.key
        try:
            return c_value_to_py(c_val, fence_t)
        finally:
            _eastc.east_value_release(c_val)

    def get_key(self, object key):
        """Keyed lookup — ``(found, value)`` for Dict roots, ``(found, None)``
        for Set membership. One fence binary search plus at most one cached
        segment decode, all in east-c."""
        cdef _eastc.EastType* kt = self._type.data.element
        if self._type.kind == _eastc.EAST_TYPE_DICT:
            kt = self._type.data.dict.key
        cdef _eastc.EastValue* c_key = py_value_to_c(key, kt)
        cdef _eastc.EastValue* c_val = NULL
        cdef int rc = _eastc.east_beast2_pages_get_key(self._p, c_key, &c_val)
        _eastc.east_value_release(c_key)
        if rc < 0:
            _consume_eastc_error("east-c beast2 v5 keyed read failed")
        if c_val == NULL:
            return (rc == 1, None)
        try:
            return (True, c_value_to_py(c_val, self._out_type.data.dict.value))
        finally:
            _eastc.east_value_release(c_val)

    def get_keys(self, object keys):
        """Batched Dict lookup — ``(found, missing)``: a dict of the present
        pairs and the set of absent keys. east-c merges the sorted keys
        against the fences, so each owning segment decodes exactly once."""
        cdef _eastc.EastType* set_t = _eastc.east_set_type(self._type.data.dict.key)
        cdef _eastc.EastValue* c_keys = py_value_to_c(keys, set_t)
        cdef _eastc.EastValue* c_missing = NULL
        cdef _eastc.EastValue* c_found = _eastc.east_beast2_pages_get_keys(
            self._p, c_keys, &c_missing)
        _eastc.east_value_release(c_keys)
        if c_found == NULL:
            _consume_eastc_error("east-c beast2 v5 batched keyed read failed")
        try:
            return (c_value_to_py(c_found, self._out_type), c_value_to_py(c_missing, set_t))
        finally:
            _eastc.east_value_release(c_found)
            _eastc.east_value_release(c_missing)

    def range(self, object from_end, object to_end):
        """The rows ``(lo, hi)`` of a Set or Dict root between two ends, in
        the pager's own row numbering (#1616, D6) — each end ``None``, left
        open, or ``(value, type, past)``. The fences are bisected and the one
        segment that can hold each end is read, through the cache; no segment
        between them is. Placed by the keys as the wire holds them, so it
        answers the same under a projection. Raises RuntimeError with east-c's
        message where a keyed read refuses."""
        cdef _RangeEnd f
        cdef _RangeEnd t
        cdef size_t lo = 0
        cdef size_t hi = 0
        cdef bint ok
        _range_end(from_end, &f)
        try:
            _range_end(to_end, &t)
        except BaseException:
            _range_end_free(&f)
            raise
        ok = _eastc.east_beast2_pages_range(self._p, f.value, f.type, f.past,
                                            t.value, t.type, t.past, &lo, &hi)
        _range_end_free(&f)
        _range_end_free(&t)
        if not ok:
            _consume_eastc_error("east-c beast2 v5 key range failed")
        return (lo, hi)

    def range_rows(self, object from_end, object to_end):
        """The rows of a Set or Dict root between two ends, each end as
        :meth:`range` takes it, as one read-only collection of their own
        (#1616): placed as :meth:`range` places them, and the segments they
        span read once each, as east-c's view of a lazily opened value reads
        them — the two the ends land in through the cache, those between them
        decoded fresh. The collection is frozen at every depth, so it refuses
        a change wherever one is made. Under a projection its rows are the
        projected ones. Raises RuntimeError with east-c's message where
        :meth:`range` refuses."""
        cdef _RangeEnd f
        cdef _RangeEnd t
        cdef _eastc.EastValue* c_val
        _range_end(from_end, &f)
        try:
            _range_end(to_end, &t)
        except BaseException:
            _range_end_free(&f)
            raise
        c_val = _eastc.east_beast2_pages_range_rows(self._p, f.value, f.type, f.past,
                                                    t.value, t.type, t.past)
        _range_end_free(&f)
        _range_end_free(&t)
        if c_val == NULL:
            _consume_eastc_error("east-c beast2 v5 key range failed")
        try:
            return c_value_to_py(c_val, self._out_type)
        finally:
            _eastc.east_value_release(c_val)

    def end_key(self, bint greatest):
        """The least key of a Set or Dict root, or the greatest, as
        ``(found, key)`` — ``(False, None)`` for a collection that holds
        nothing. The least is the first segment's fence; the greatest is read
        from the last segment, through the cache, and no other is decoded.
        Read as the wire holds it, so it is the same under a projection.
        Raises RuntimeError with east-c's message where a keyed read
        refuses."""
        cdef _eastc.EastType* kt = self._type.data.element
        if self._type.kind == _eastc.EAST_TYPE_DICT:
            kt = self._type.data.dict.key
        cdef _eastc.EastValue* c_key = NULL
        cdef int rc = _eastc.east_beast2_pages_end_key(self._p, greatest, &c_key)
        if rc < 0:
            _consume_eastc_error("east-c beast2 v5 end key failed")
        if rc == 0:
            return (False, None)
        try:
            return (True, c_value_to_py(c_key, kt))
        finally:
            _eastc.east_value_release(c_key)

    def stats(self):
        """What the pager's reads have cost so far, as ``(segments_decoded,
        fences_probed)`` — every segment decode, cached or fresh. For tests:
        a count where a clock would be noise."""
        cdef size_t decoded = 0
        cdef size_t fences = 0
        _eastc.east_beast2_pages_stats(self._p, &decoded, &fences)
        return (decoded, fences)

    def find_sorted(self, object target, bint last):
        """Global insertion index for ``target`` over a sorted Array file —
        fences pick the boundary segment, its in-segment search adds the base."""
        cdef _eastc.EastValue* c_target = py_value_to_c(target, self._type.data.element)
        cdef size_t idx = 0
        cdef bint ok = _eastc.east_beast2_pages_find_sorted(self._p, c_target, last, &idx)
        _eastc.east_value_release(c_target)
        if not ok:
            _consume_eastc_error("east-c beast2 v5 find_sorted failed")
        return idx

    def segment_disjoint(self, object i):
        """Segment ``i`` under the keyed-read disjointness contract (Set/Dict
        roots): fences verified ascending, the decoded segment's greatest key
        checked against the next fence — the stream the W4 folds consume."""
        cdef _eastc.EastValue* c_val = _eastc.east_beast2_pages_segment_disjoint(
            self._p, <size_t>i)
        if c_val == NULL:
            _consume_eastc_error("east-c beast2 v5 disjoint segment read failed")
        try:
            return c_value_to_py(c_val, self._out_type)
        finally:
            _eastc.east_value_release(c_val)

    def cache_stats(self):
        """What the pager's cache of decoded segments has done (#1129) — the
        cache the element and keyed reads go through — in decoded weight, the
        number every runtime gives a segment: ``hits``, ``evictions`` (to stay
        within the budget), ``dropped_behind`` (behind reads in key order),
        ``segments`` and ``weight`` (what it holds now), ``peak_weight`` and
        ``budget``. For tests."""
        cdef _eastc.Beast2PagesCacheStats s
        _eastc.east_beast2_pages_cache_stats(self._p, &s)
        return {
            "hits": s.hits,
            "evictions": s.evictions,
            "dropped_behind": s.dropped_behind,
            "segments": s.segments,
            "weight": s.weight,
            "peak_weight": s.peak_weight,
            "budget": s.budget,
        }

    def __dealloc__(self):
        if self._p != NULL:
            _eastc.east_beast2_pages_free(self._p)
        if self._type != NULL:
            _eastc.east_type_release(self._type)


cdef bytes _c_path(object path):
    """A path as the bytes east-c's fopen reads: the ANSI code page on
    Windows, the filesystem encoding elsewhere."""
    import os

    if os.name == "nt":
        return str(path).encode("mbcs")
    return os.fsencode(path)


def _merge_blobs(object input_paths, object output_path, object merge=None,
                 bint union_mode=False, object range_path=None, bint output_manifest=False,
                 object runs_dir=None):
    """Merge sorted Set or Dict blobs of one type into one — east-c's
    ``east_merge_blobs`` (east/merge.h), the very code a merge unit runs, so
    every runner writes the same bytes (#770). Every input is read
    segment by segment through a mapping, a heap over the inputs yields keys
    in East order, and the output goes through the canonical element writer,
    byte-identical to the paged encode of the merged value. More than 32 inputs
    merge in rounds of 32, what each writes kept in ``runs_dir``, a directory
    made for them and removed after; without one they are refused. Equal keys fold
    in input order — ``merge`` (a compiled
    ``(K, V, V) -> V`` East function) on Dict inputs, ``union_mode`` (the
    first element stands) on Set inputs — and are the duplicate error
    without a fold. With ``range_path`` — a beast2 blob of ``Struct{from:
    Option<K>, to: Option<K>}`` over the inputs' key type, an absent bound
    open — only the keys in ``[from, to)`` merge: every input is sought to
    the segment owning ``from`` through its fences. An input may be a
    manifest directory (its manifest's path); with ``output_manifest`` the
    output is written as one.

    Returns ``{"inputs", "entries", "folds"}``. Raises ValueError with
    east-c's message — an input of another type than input 0's, an Array,
    keys that do not ascend, a fold whose signature does not match the
    inputs, bounds of another shape than the inputs' key type, a file that
    cannot be opened — leaving the output unfinalised.
    """
    _ensure_eastc_runtime()
    encoded = [_c_path(p) for p in input_paths]
    cdef bytes out_bytes = _c_path(output_path)
    cdef bytes range_bytes = _c_path(range_path) if range_path is not None else b""
    cdef bytes runs_bytes = _c_path(runs_dir) if runs_dir is not None else b""
    cdef size_t n = len(encoded)
    cdef const char** c_paths = <const char**>malloc((n if n > 0 else 1) * sizeof(char*))
    if c_paths == NULL:
        raise MemoryError()
    cdef size_t i
    for i in range(n):
        c_paths[i] = <const char*>(<bytes>encoded[i])
    cdef _eastc.EastCompiledFn* merge_fn = NULL
    if merge is not None:
        merge_fn = <_eastc.EastCompiledFn*><uintptr_t>merge._eastc_handle._compiled
    cdef _eastc.EastMergeConfig cfg
    memset(&cfg, 0, sizeof(cfg))
    cfg.input_paths = c_paths
    cfg.num_inputs = n
    cfg.output_path = <const char*>out_bytes
    cfg.output_manifest = output_manifest
    cfg.merge_fn = merge_fn
    cfg.union_mode = union_mode
    cfg.range_path = <const char*>range_bytes if range_path is not None else NULL
    cfg.runs_dir = <const char*>runs_bytes if runs_dir is not None else NULL
    cdef _eastc.EastMergeStats st
    cdef bint ok
    try:
        ok = _eastc.east_merge_blobs(&cfg, &st)
    finally:
        free(c_paths)
    if not ok:
        _consume_eastc_error("merge failed", ValueError)
    return {"inputs": st.inputs, "entries": st.entries, "folds": st.folds}


# ─── The runner protocol (east/unit.h) ────────────────────────────────────
#
# What `east-py exec` reads and writes, through the very code the east-c CLI
# runs: the unit, the result, the sink a running program's output goes
# through, the merge of a unit's parts and its patch — so the two runners read
# the same units and write the same bytes.


# Each in its C enum's order.
_UNIT_OUTPUT_KINDS = ("value", "array", "set", "dict", "fold")
_UNIT_STEP_KINDS = ("run", "merge", "intake", "patch")
_UNIT_OUTCOMES = ("ok", "failed", "conflict", "refused")


cdef object _py_path(const char* path):
    """A path east-c returned, as python text — ``_c_path`` undone."""
    import os

    if path == NULL:
        return None
    cdef bytes raw = path
    if os.name == "nt":
        return raw.decode("mbcs")
    return os.fsdecode(raw)


cdef object _py_text(const char* text):
    """Text east-c returned, or None for NULL."""
    return None if text == NULL else (<bytes>text).decode("utf-8", errors="replace")


cdef dict _py_unit_step(const _eastc.EastUnitStep* step):
    """One step of a unit, as :func:`_read_unit` gives it."""
    cdef size_t i
    inputs = []
    for i in range(step.num_inputs):
        inputs.append(_py_path(step.inputs[i]))
    jobs = []
    for i in range(step.num_jobs):
        jobs.append({
            "base": _py_path(step.jobs[i].base),
            "ops": _py_path(step.jobs[i].ops),
            "delta": _py_path(step.jobs[i].delta),
            "arm": _py_text(step.jobs[i].arm),
            "source": _py_text(step.jobs[i].source),
            "sum": bool(step.jobs[i].sum),
            "fold": _py_path(step.jobs[i].fold),
            "output": _py_path(step.jobs[i].output),
        })
    return {
        "kind": _UNIT_STEP_KINDS[<int>step.kind],
        "jobs": jobs,
        "program": _py_path(step.program),
        "inputs": inputs,
        "whole": bool(step.whole),
        "range": _py_path(step.range),
        "type": _py_path(step.type),
        "segments": (step.segments_from, step.segments_to) if step.has_segments else None,
        "output": {
            # east-c reads a changes output as a dict's, marked.
            "kind": "changes" if step.output.changes else _UNIT_OUTPUT_KINDS[<int>step.output.kind],
            "path": _py_path(step.output.path),
            "merge": _py_path(step.output.merge),
            "zero": _py_path(step.output.zero),
            "combine": _py_path(step.output.combine),
        },
    }


def _read_unit(object path):
    """The unit file at ``path`` as a dict: ``steps``, ``platforms``,
    ``threads``, ``fetch`` (whether the host places the segments of the
    collections the unit reads as the runner asks for them), ``result``, and
    ``refusal``: why no step of it can be begun, or None.

    Each step is a dict of its ``kind`` (``run``, ``merge``, ``intake`` or
    ``patch``); ``jobs`` (a patch's: each its ``base``, its ``ops`` file or the
    ``delta``, ``arm``, ``source`` and ``sum`` its ops are, its ``fold`` and its
    ``output``, None for what it has not); ``program``; ``inputs`` (a merge's
    parts, an intake's delivery); ``whole`` (a run's ``decode``: whether every
    input is decoded whole before the program runs, rather than each collection
    opened lazily); ``range``; ``type`` and ``segments`` (an intake's type file,
    and ``(from, to)`` of its delivery's segments or None); and ``output`` (its
    ``kind`` and its ``path``, ``merge``, ``zero`` and ``combine``). Every path
    is resolved against the unit file's directory. Raises ValueError with
    east-c's message when the file does not hold a unit."""
    _ensure_eastc_runtime()
    cdef bytes c_path = _c_path(path)
    cdef _eastc.EastUnit* unit = _eastc.east_unit_read(<const char*>c_path)
    if unit == NULL:
        _consume_eastc_error("the unit cannot be read", ValueError)
    cdef size_t i
    try:
        steps = []
        for i in range(unit.num_steps):
            steps.append(_py_unit_step(&unit.steps[i]))
        platforms = []
        for i in range(unit.num_platforms):
            platforms.append((<bytes>unit.platforms[i]).decode("utf-8"))
        return {
            "refusal": _py_text(_eastc.east_unit_refusal(unit)),
            "steps": steps,
            "platforms": platforms,
            "threads": unit.threads,
            "fetch": bool(unit.fetch),
            "result": _py_path(unit.result),
        }
    finally:
        _eastc.east_unit_free(unit)


# The environment variable east-c's manifest openers read (serialization.h):
# ``exec`` sets it to ``1`` in its own process when its unit's ``fetch`` asks
# for segments as they are read, so a read of an absent segment asks the host.
_FETCH_SEGMENTS_ENV = (<bytes>_eastc.EAST_BEAST2_FETCH_SEGMENTS_ENV).decode("ascii")


def _write_unit_result(object path, object outcome, object steps, object peak_bytes):
    """Write a unit's result to ``path``.

    ``outcome`` is how the unit ended: its ``status`` (``ok``, ``failed``,
    ``conflict`` or ``refused``); the ``message`` of one that is not ok, with a
    failure's and a conflict's ``locations``, ``(filename, line, column)``
    innermost first; a conflict's ``job``, its place in its step's jobs; and a
    refusal's ``refusal``, the delta's case that says why. ``steps`` holds, for
    each step begun, its ``timings`` (``load``, ``compile``, ``execute`` and
    ``output``, in milliseconds) and ``unchanged``, the places of a patch's jobs
    that had nothing to apply. Raises OSError with east-c's message when it
    cannot be written."""
    _ensure_eastc_runtime()
    cdef bytes c_path = _c_path(path)
    # C text, in which C0 80 stands for a NUL (east/eval_result.h).
    cdef bytes c_message = well_formed(outcome["message"] or "").encode("utf-8").replace(b"\0", b"\xc0\x80")
    cdef bytes c_refusal = (outcome["refusal"] or "").encode("utf-8")
    cdef list locations = outcome["locations"]
    cdef list names = [str(location[0]).encode("utf-8") for location in locations]
    cdef list unchanged = [job for step in steps for job in step["unchanged"]]
    cdef size_t n = len(names)
    cdef size_t n_steps = len(steps)
    cdef size_t n_unchanged = len(unchanged)
    cdef _eastc.EastUnitLocation* c_locations = <_eastc.EastUnitLocation*>malloc(
        (n if n > 0 else 1) * sizeof(_eastc.EastUnitLocation))
    cdef _eastc.EastUnitStepResult* c_steps = <_eastc.EastUnitStepResult*>malloc(
        (n_steps if n_steps > 0 else 1) * sizeof(_eastc.EastUnitStepResult))
    # Every step's jobs, one step's after another's.
    cdef size_t* c_unchanged = <size_t*>malloc((n_unchanged if n_unchanged > 0 else 1) * sizeof(size_t))
    cdef _eastc.EastUnitResult result
    cdef int status = _UNIT_OUTCOMES.index(outcome["status"])
    cdef size_t i
    cdef size_t at = 0
    cdef bint written
    try:
        if c_locations == NULL or c_steps == NULL or c_unchanged == NULL:
            raise MemoryError()
        for i in range(n):
            c_locations[i].filename = <const char*>(<bytes>names[i])
            c_locations[i].line = locations[i][1]
            c_locations[i].column = locations[i][2]
        for i in range(n_unchanged):
            c_unchanged[i] = unchanged[i]
        for i in range(n_steps):
            timings = steps[i]["timings"]
            c_steps[i].load_ms = timings["load"]
            c_steps[i].compile_ms = timings["compile"]
            c_steps[i].execute_ms = timings["execute"]
            c_steps[i].output_ms = timings["output"]
            c_steps[i].unchanged = &c_unchanged[at]
            c_steps[i].num_unchanged = len(steps[i]["unchanged"])
            at += c_steps[i].num_unchanged
        memset(&result, 0, sizeof(result))
        result.outcome = <_eastc.EastUnitOutcome>status
        result.job = outcome["job"] or 0
        result.refusal = <const char*>c_refusal
        result.message = <const char*>c_message
        result.locations = c_locations
        result.num_locations = n
        result.peak_bytes = peak_bytes
        result.steps = c_steps
        result.num_steps = n_steps
        written = _eastc.east_unit_write_result(<const char*>c_path, &result)
    finally:
        free(c_locations)
        free(c_steps)
        free(c_unchanged)
    if not written:
        _consume_eastc_error("the result cannot be written", OSError)


cdef _eastc.EastSourceMap* _program_source_map(object program):
    """The source map of ``program``, a compiled East function: what a
    collection output that holds functions is written under, so the closures
    the program returns keep their lines. NULL for None."""
    if program is None:
        return NULL
    cdef _eastc.EastCompiledFn* fn = <_eastc.EastCompiledFn*><uintptr_t>program._eastc_handle._compiled
    return fn.source_map if fn != NULL else NULL


def _write_unit_value(object py_type, object path, object value, object program=None,
                      object part=None):
    """Write a value output: a collection as a manifest directory at
    ``path``, anything else as one blob there — east-c's writer, so the bytes
    are the east-c CLI's for the same value. A collection that holds
    functions is written under ``program``'s source map, so its closures keep
    their lines — or, for a merge of fold partials, under the map the header
    of ``part``, the first partial, holds. A frozen or paged hold passes its C
    value through. Raises OSError with east-c's message."""
    _ensure_eastc_runtime()
    cdef bytes c_path = _c_path(path)
    cdef _eastc.EastType* c_type = py_type_to_c(py_type)
    cdef _eastc.EastValue* c_val = NULL
    cdef _eastc.EastSourceMap* sm = _program_source_map(program)
    cdef _eastc.EastSourceMap* part_sm = NULL
    cdef bytes c_part
    if part is not None and _eastc.east_type_holds_function(c_type):
        c_part = _c_path(part)
        part_sm = _eastc.east_merge_part_source_map(<const char*>c_part)
        sm = part_sm
    try:
        hold = getattr(value, "_east_c_value", None)
        if hold is None:
            hold = getattr(value, "_east_c_paged", None)
        if hold is not None:
            c_val = <_eastc.EastValue*><uintptr_t>hold
            _eastc.east_value_retain(c_val)
        else:
            c_val = py_value_to_c(value, c_type)
        if not _eastc.east_unit_write_value(<const char*>c_path, c_val, c_type, sm):
            _consume_eastc_error("the output cannot be written", OSError)
    finally:
        if c_val != NULL:
            _eastc.east_value_release(c_val)
        if part_sm != NULL:
            _eastc.east_source_map_release(part_sm)
        _eastc.east_type_release(c_type)


cdef struct _SinkEntry:
    # The sink's own function value (retained): its invoke is the entry each
    # emission takes, reading the EastUnitSink* from its userdata.
    _eastc.EastValue* sink_fn
    # The _UnitSinkCore (one reference): the sink the entry reaches into lives
    # exactly as long as the core, so every function value handed out holds
    # the core.
    PyObject* owner


cdef _eastc.EvalResult _sink_invoke(_eastc.EastCompiledFn* self,
                                    _eastc.EastValue** args, size_t n) noexcept:
    """Forward one emission to the sink's entry — pure C, no python per
    emission."""
    cdef _SinkEntry* entry = <_SinkEntry*>self.invoke_userdata
    return _eastc.east_call(entry.sink_fn.data.function.compiled, args, n)


cdef void _sink_release(void* ud) noexcept with gil:
    cdef _SinkEntry* entry = <_SinkEntry*>ud
    if entry == NULL:
        return
    if entry.sink_fn != NULL:
        _eastc.east_value_release(entry.sink_fn)
    Py_XDECREF(entry.owner)
    free(entry)


cdef class _UnitSinkCore:
    """Owner of one east-c unit sink (east/unit.h): where a running program's
    emitted output goes.

    ``kind`` is the output's kind — ``array``, ``set``, ``dict``, ``changes`` or
    ``fold``; ``emit_types`` the emit parameter's argument types; ``path`` the
    output's directory, or a fold's file. A dict's equal keys fold with
    ``merge``, a compiled ``(K, V, V) -> V``, and so do changes', which are
    written as a dict is, of any length; a fold folds every emitted value into an
    accumulator with ``combine``, a compiled ``(T, T) -> T``, starting at
    ``zero``. A collection that holds functions is written under
    ``program``'s source map, the compiled program emitting it, so its
    closures keep their lines. Raises ValueError with east-c's message when a
    function does not fit the output, or an output directory holds anything
    already.
    """

    cdef _eastc.EastUnitSink* _sink
    cdef _eastc.EastValue* _sink_fn  # retained: the sink's function value
    cdef _eastc.EastType* _fn_t      # the emit parameter's function type
    cdef object _merge               # borrowed by the sink for its lifetime
    cdef object _combine             # borrowed by the sink for its lifetime

    def __cinit__(self, str kind, object emit_types, object path, object merge=None,
                  object combine=None, object zero=None, object program=None):
        from east.types.types import FunctionType, NullType

        _ensure_eastc_runtime()
        self._fn_t = py_type_to_c(FunctionType(list(emit_types), NullType))
        cdef bytes c_path = _c_path(path)
        cdef _eastc.EastUnitOutput output
        memset(&output, 0, sizeof(output))
        output.changes = kind == "changes"
        cdef int kind_index = _UNIT_OUTPUT_KINDS.index("dict" if output.changes else kind)
        output.kind = <_eastc.EastUnitOutputKind>kind_index
        output.path = <char*>c_path
        cdef _eastc.EastCompiledFn* merge_fn = NULL
        cdef _eastc.EastCompiledFn* combine_fn = NULL
        if merge is not None:
            merge_fn = <_eastc.EastCompiledFn*><uintptr_t>merge._eastc_handle._compiled
            self._merge = merge
        if combine is not None:
            combine_fn = <_eastc.EastCompiledFn*><uintptr_t>combine._eastc_handle._compiled
            self._combine = combine
        cdef _eastc.EastValue* c_zero = NULL
        if zero is not None:
            hold = getattr(zero, "_east_c_value", None)
            if hold is not None:
                c_zero = <_eastc.EastValue*><uintptr_t>hold
                _eastc.east_value_retain(c_zero)
            else:
                c_zero = py_value_to_c(zero, self._fn_t.data.function.inputs[0])
        try:
            self._sink = _eastc.east_unit_sink_new(&output, self._fn_t, merge_fn, combine_fn,
                                                   c_zero, _program_source_map(program))
        finally:
            # The sink retains the zero it keeps.
            if c_zero != NULL:
                _eastc.east_value_release(c_zero)
        if self._sink == NULL:
            _consume_eastc_error("exec: the output cannot be opened", ValueError)
        self._sink_fn = _eastc.east_unit_sink_function(self._sink, self._fn_t)
        if self._sink_fn == NULL:
            raise MemoryError()

    def __dealloc__(self):
        if self._sink_fn != NULL:
            _eastc.east_value_release(self._sink_fn)
        if self._sink != NULL:
            _eastc.east_unit_sink_free(self._sink)
        if self._fn_t != NULL:
            _eastc.east_type_release(self._fn_t)

    def function_value(self):
        """The emit capability, as the bridge's call wrapper around the
        sink's function value: passed to a compiled body's trailing parameter
        it hands east-c the value itself, so every emission runs in C.

        It is also callable (issue #592), so a harness that invokes a
        ``@platform_function`` directly from python can hand it over: called
        on plain values it marshals one emission through the sink, and called
        from inside a trace it lowers to an IR ``Call`` on the sink (#561). The
        value holds this core, so the sink stays open while any copy of it
        lives."""
        cdef _SinkEntry* entry = <_SinkEntry*>malloc(sizeof(_SinkEntry))
        if entry == NULL:
            raise MemoryError()
        entry.sink_fn = self._sink_fn
        _eastc.east_value_retain(entry.sink_fn)
        entry.owner = <PyObject*>self
        Py_INCREF(self)
        cdef _eastc.EastValue* fv = _eastc.east_foreign_function(
            <_eastc.EastInvokeFn>_sink_invoke, <void*>entry, _sink_release, self._fn_t)
        if fv == NULL:
            # east_foreign_function released the entry (and its references).
            raise MemoryError()
        try:
            return c_value_to_py(fv, self._fn_t)
        finally:
            _eastc.east_value_release(fv)  # the wrapper owns it from here

    def finish(self):
        """Write what is still open — a set's or a dict's one part, its runs
        merged; the array's manifest; the fold's accumulator. On failure
        EastError carries the sink's message and the output is left without
        its manifest."""
        if _eastc.east_unit_sink_finish(self._sink, NULL):
            return
        msg = take_message(_eastc.east_builtin_get_error(), "exec: the output cannot be written")
        from east.runtime.errors import EastError
        raise EastError(msg, [])


def _unit_merge_parts(object parts, object path, str kind, object range_path=None,
                      object merge=None):
    """A merge's set, dict or changes ``parts`` merged into one,
    ``<path>/0.beast2`` — east-c's ``east_unit_merge_parts``: a key several
    parts hold collapses (a set) or folds with ``merge``, a compiled
    ``(K, V, V) -> V`` (a dict and changes), in part order, over the keys in the
    ``range_path`` file's ``[from, to)`` when there is one. Raises ValueError
    with east-c's message."""
    _ensure_eastc_runtime()
    encoded = [_c_path(p) for p in parts]
    cdef bytes c_dir = _c_path(path)
    cdef bytes c_range = _c_path(range_path) if range_path is not None else b""
    cdef size_t n = len(encoded)
    cdef char** c_parts = <char**>malloc((n if n > 0 else 1) * sizeof(char*))
    if c_parts == NULL:
        raise MemoryError()
    cdef size_t i
    for i in range(n):
        c_parts[i] = <char*>(<bytes>encoded[i])
    cdef _eastc.EastUnitStep step
    memset(&step, 0, sizeof(step))
    step.kind = _eastc.EAST_UNIT_MERGE
    step.inputs = c_parts
    step.num_inputs = n
    step.range = <char*>c_range if range_path is not None else NULL
    step.output.kind = _eastc.EAST_UNIT_SET if kind == "set" else _eastc.EAST_UNIT_DICT
    step.output.changes = kind == "changes"
    step.output.path = <char*>c_dir
    cdef _eastc.EastCompiledFn* merge_fn = NULL
    if merge is not None:
        merge_fn = <_eastc.EastCompiledFn*><uintptr_t>merge._eastc_handle._compiled
    cdef bint ok
    try:
        ok = _eastc.east_unit_merge_parts(&step, merge_fn)
    finally:
        free(c_parts)
    if not ok:
        _consume_eastc_error("exec: the parts cannot be merged", ValueError)


def _unit_intake(object input_path, object type_path, object segments, object output_path):
    """An intake's delivery taken in — east-c's ``east_unit_intake``, the
    very code the east-c CLI runs: ``input_path`` read a segment at a time as
    the ``type_path`` file declares it, and written through the Writer as the
    manifest directory at ``output_path``; ``segments`` is ``(from, to)`` of
    the delivery's segments, or None for all of them. Returns ``{"rows",
    "segments", "rewritten"}``. Raises ValueError with the refusal every runner
    makes."""
    _ensure_eastc_runtime()
    cdef bytes c_input = _c_path(input_path)
    cdef bytes c_type = _c_path(type_path)
    cdef bytes c_output = _c_path(output_path)
    cdef char* inputs[1]
    inputs[0] = <char*>c_input
    cdef _eastc.EastUnitStep step
    memset(&step, 0, sizeof(step))
    step.kind = _eastc.EAST_UNIT_INTAKE
    step.inputs = inputs
    step.num_inputs = 1
    step.type = <char*>c_type
    if segments is not None:
        step.has_segments = True
        step.segments_from = segments[0]
        step.segments_to = segments[1]
    step.output.kind = _eastc.EAST_UNIT_VALUE
    step.output.path = <char*>c_output
    cdef _eastc.EastBeast2IntakeStats stats
    if not _eastc.east_unit_intake(&step, &stats):
        _consume_eastc_error("exec: the delivery cannot be taken in", ValueError)
    return {"rows": stats.rows, "segments": stats.segments, "rewritten": stats.rewritten}


cdef char* _held(list held, bytes text):
    """``text`` as a C string that lives as long as ``held``, or NULL for
    None."""
    if text is None:
        return NULL
    held.append(text)
    return <char*>text


def _unit_patch(object jobs):
    """A patch's jobs done — east-c's ``east_unit_patch``, the very code
    the east-c CLI runs: each job's ops applied to the Set or Dict its base
    manifest names, and the manifest of the patched collection written beside
    the segments the base does not hold. ``jobs`` are the step's, as
    :func:`_read_unit` gives them. A job's delta is read, and its fold loaded
    and compiled against no platform, in east-c.

    Returns how the patch ended, never raising for it: its ``status`` (``ok``,
    ``failed``, ``conflict`` or ``refused``), a conflict's ``job``, a refusal's
    ``refusal``, the ``message`` of one that is not ok and its ``locations``
    (``(filename, line, column)``, innermost first), ``unchanged``, the places
    of the jobs that had nothing to apply, and ``timings``, the milliseconds
    each phase took."""
    _ensure_eastc_runtime()
    # Every path's and name's bytes, kept alive for the call.
    cdef list held = []
    cdef size_t n = len(jobs)
    cdef _eastc.EastUnitPatchJob* c_jobs = <_eastc.EastUnitPatchJob*>malloc(
        (n if n > 0 else 1) * sizeof(_eastc.EastUnitPatchJob))
    cdef _eastc.EastUnitStep step
    cdef _eastc.EastUnitPatchOutcome outcome
    cdef size_t i
    memset(&outcome, 0, sizeof(outcome))
    try:
        if c_jobs == NULL:
            raise MemoryError()
        for i in range(n):
            job = jobs[i]
            paths = {name: None if job[name] is None else _c_path(job[name])
                     for name in ("base", "ops", "delta", "fold", "output")}
            c_jobs[i].base = _held(held, paths["base"])
            c_jobs[i].ops = _held(held, paths["ops"])
            c_jobs[i].delta = _held(held, paths["delta"])
            c_jobs[i].arm = _held(held, None if job["arm"] is None else job["arm"].encode("utf-8"))
            c_jobs[i].source = _held(held, None if job["source"] is None else job["source"].encode("utf-8"))
            c_jobs[i].sum = job["sum"]
            c_jobs[i].fold = _held(held, paths["fold"])
            c_jobs[i].output = _held(held, paths["output"])
        memset(&step, 0, sizeof(step))
        step.kind = _eastc.EAST_UNIT_PATCH
        step.jobs = c_jobs
        step.num_jobs = n
        _eastc.east_unit_patch(&step, &outcome)
        locations = []
        for i in range(outcome.num_locations):
            filename = b""
            if outcome.locations[i].filename != NULL:
                filename = <bytes>outcome.locations[i].filename
            locations.append((filename.decode("utf-8", errors="replace"),
                              outcome.locations[i].line, outcome.locations[i].column))
        message = None
        if outcome.message != NULL:
            message = message_text(outcome.message)
        return {
            "status": _UNIT_OUTCOMES[<int>outcome.outcome],
            "job": outcome.job,
            "refusal": _py_text(outcome.refusal),
            "message": message,
            "locations": locations,
            "unchanged": [outcome.unchanged[i] for i in range(outcome.num_unchanged)],
            "timings": {
                "load": outcome.load_ms,
                "compile": outcome.compile_ms,
                "execute": outcome.execute_ms,
                "output": outcome.output_ms,
            },
        }
    finally:
        _eastc.east_unit_patch_outcome_free(&outcome)
        free(c_jobs)


def _set_thread_limit(int threads):
    """Cap every pool east-c starts from now on at ``threads`` — a runner's
    grant for the unit it runs; one frames every output inline."""
    _eastc.east_set_thread_limit(threads)


def _peak_bytes():
    """This process's peak resident memory in bytes — east-c's measurement,
    so a unit's ``peakBytes`` means the same on every runner and every
    platform: the high-water mark exec resets on Linux, the peak working set
    on Windows, ``ru_maxrss`` elsewhere."""
    cdef object kb = _eastc.east_peak_rss_kb()
    return kb * 1024


def _resident_bytes():
    """This process's resident memory now, in bytes — east-c's measurement,
    as the east-c CLI takes it around an input it decodes whole: the resident
    pages on Linux, the task's resident size on macOS, the working set on
    Windows; 0 where the platform does not say."""
    cdef object kb = _eastc.east_resident_kb()
    return kb * 1024


def _paged_hydrated_bytes(uintptr_t ptr):
    """The resident memory, in bytes, that decoding a lazily opened input whole
    added — an operation the pager cannot serve decodes it once — or None when
    ``ptr`` is not a paged value that has been decoded whole."""
    if ptr == 0:
        return None
    cdef object kb = _eastc.east_paged_hydrated_kb(<_eastc.EastValue*>ptr)
    if kb < 0:
        return None
    return kb * 1024


def _paged_set_label(uintptr_t ptr, str label):
    """Name a lazily opened input for east-c's profiler, which times its
    segment decodes as an entry of that name — ``input N``, as the runners'
    verbose account names it. Nothing when ``ptr`` is not a paged value."""
    if ptr == 0:
        return
    cdef bytes c_label = label.encode("utf-8")
    _eastc.east_paged_set_label(<_eastc.EastValue*>ptr, <const char*>c_label)


def _beast2_read_type(object data):
    """The type schema embedded in a beast2-full blob (v4 or v5), as the
    python type descriptor. Parses only the header — no value decodes."""
    cdef const uint8_t[::1] view = data
    _ensure_eastc_runtime()
    cdef const uint8_t* ptr = <const uint8_t*>_EMPTY
    cdef size_t n = <size_t>view.shape[0]
    if n > 0:
        ptr = &view[0]
    cdef _eastc.EastType* c_type = _eastc.east_beast2_extract_type(ptr, n)
    if c_type == NULL:
        _consume_eastc_error("beast2: could not extract the type schema", ValueError)
    try:
        return _c_type_tag_to_py_type(c_type)
    finally:
        _eastc.east_type_release(c_type)


def _beast2_splice_extents(object data):
    """Byte extents of one indexed v5 blob (issue #484), parsed by east-c.

    Returns a dict of wire offsets and flags; raises ValueError with east-c's
    message on anything malformed. Never decodes a value.
    """
    cdef const uint8_t[::1] view = data
    _ensure_eastc_runtime()
    cdef const uint8_t* ptr = NULL
    if view.shape[0] > 0:
        ptr = &view[0]
    cdef _eastc.Beast2SpliceExtents* e = _eastc.east_beast2_splice_extents(
        ptr, <size_t>view.shape[0])
    if e == NULL:
        _consume_eastc_error("east-c beast2 v5 splice extents failed", ValueError)
    try:
        return {
            "prefix_end": e.prefix_end,
            "segments_end": e.segments_end,
            "index_offset": e.index_offset,
            "offsets": tuple(e.offsets[i] for i in range(e.segment_count)),
            "counts": tuple(e.counts[i] for i in range(e.segment_count)),
            "self_contained": e.self_contained != 0,
            "source_map_empty": e.source_map_empty != 0,
        }
    finally:
        _eastc.east_beast2_splice_extents_free(e)


def _beast2_splice_tail(object offsets, object counts, object stream_end):
    """Terminator + merged index + footer bytes for a spliced stream (east-c)."""
    _ensure_eastc_runtime()
    cdef size_t n = len(offsets)
    if n != <size_t>len(counts):
        raise ValueError("splice tail: offsets and counts must be the same length")
    cdef size_t* c_offsets = <size_t*>malloc(n * sizeof(size_t)) if n else NULL
    cdef size_t* c_counts = <size_t*>malloc(n * sizeof(size_t)) if n else NULL
    cdef _eastc.ByteBuffer* buf = NULL
    cdef size_t i
    try:
        if n and (c_offsets == NULL or c_counts == NULL):
            raise MemoryError()
        for i in range(n):
            c_offsets[i] = <size_t>offsets[i]
            c_counts[i] = <size_t>counts[i]
        buf = _eastc.east_beast2_splice_tail(c_offsets, c_counts, n, <size_t>stream_end)
        if buf == NULL:
            _consume_eastc_error("east-c beast2 v5 splice tail failed")
        return <bytes>buf.data[:buf.len]
    finally:
        if buf != NULL:
            _eastc.byte_buffer_free(buf)
        free(c_offsets)
        free(c_counts)


cpdef str beast2_auto_to_east_text(bytes data):
    """Decode a beast2-full blob using its embedded type and return the value
    rendered as east-text. Useful for CLI tools that want to inspect a value
    file without knowing the type in advance.
    """
    _ensure_eastc_runtime()
    cdef const uint8_t* data_ptr = <const uint8_t*>data
    cdef size_t data_len = len(data)

    cdef _eastc.EastType *c_type = _eastc.east_beast2_extract_type(data_ptr, data_len)
    if c_type == NULL:
        _consume_eastc_error("beast2 auto-decode: input is not a beast2-full blob", ValueError)
    cdef _eastc.EastValue *c_val = _eastc.east_beast2_decode_auto(data_ptr, data_len)
    if c_val == NULL:
        _eastc.east_type_release(c_type)
        _consume_eastc_error("beast2 auto-decode failed", ValueError)

    # Taken at its length: a string's NUL is printed as itself
    cdef size_t length = 0
    cdef char *text = _eastc.east_print_value_len(c_val, c_type, &length)
    _eastc.east_value_release(c_val)
    _eastc.east_type_release(c_type)
    if text == NULL:
        raise ValueError(take_message(NULL, "east-text print failed"))
    try:
        result = text[:length].decode("utf-8", errors="replace")
    finally:
        free(text)
    return result
