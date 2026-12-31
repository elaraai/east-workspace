#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Beast v2 binary format for East types.

All encode/decode is handled by east-c via the _beast2_eastc Cython extension.
The decode entry points dispatch on the container magic's version byte, so v4
and v5 blobs decode through the same functions; only encoding picks a version,
and ``encode_beast2_with_header_for(T, version=4)`` is the escape hatch for a
reader that predates v5 (the default is v5). The v5 streaming APIs below
(``Beast2Writer``, ``iter_beast2_segments_for``) give bounded-memory encode
and decode of large collections (issue #416); the wire specification lives in
libs/east/src/serialization/beast2/v5/SPEC.md.
"""

from __future__ import annotations

import mmap
import os
from typing import TYPE_CHECKING, Any, TypedDict

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator

    from east.runtime.platform import PlatformFunction

# Beast v2 magic bytes: 0x89 "East" CRLF 0x01
BEAST2_MAGIC_BYTES = bytes([137, 69, 97, 115, 116, 13, 10, 1])

#: v4 container magic (the current default write format).
BEAST2_V4_MAGIC = bytes([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x04])
#: v5 container magic (the segment-terminated record stream).
BEAST2_V5_MAGIC = bytes([0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05])

_SEGMENTED = ("Array", "Set", "Dict")


class Beast2DecodeOptions(TypedDict, total=False):
    """Options for decoding, allowing function compilation.

    Attributes:
        platform: List of platform functions available for function compilation
    """

    platform: list[PlatformFunction]


from east.serialization._beast2_eastc import (  # type: ignore[import-not-found]  # noqa: E402
    Beast2ProjectionAlias,
    _beast2_read_type,
    _beast2_splice_extents,
    _beast2_splice_tail,
    _Beast2ElementWriterCore,
    _Beast2ManifestWriterCore,
    _Beast2PagesCore,
    _Beast2Projection,
    _Beast2ReaderCore,
    _Beast2RunSorterCore,
    _Beast2WriterCore,
    _decode_manifest_dir,
    _encode_beast2_paged,
    _encode_beast2_v5,
    _paged_range_view,
    _read_manifest,
    decode_beast2_for,
    decode_beast2_with_header_for,
    encode_beast2_for,
    encode_beast2_with_header_for,
)

# The file classes subclass the eager collection classes (#560), so the
# import is structural, not a convenience — kept at module level (the
# _beast2_eastc import above already loads east.types.values, so no cycle).
from east.types.values.collections import EastArray, EastDict, EastSet  # noqa: E402


def _check_segmented(collection_type) -> str:
    kind = getattr(collection_type, "type", None)
    if kind not in _SEGMENTED:
        raise TypeError(f"beast2 v5 streams hold Array, Set or Dict values, not {kind!r}")
    return kind


def _counters() -> dict:
    """The shared eager_stats() counter dict (projection observability, #599)."""
    from east.runtime._compiler_eastc import _eager_counters

    return _eager_counters


def _typed_or_none_t(value):
    """``type_of(value)``, or None — the fold-accumulator type for
    projection inference; None simply declines it."""
    import east.types.values as _ev

    try:
        return _ev.type_of(value)
    except Exception:
        return None


class Beast2Writer:
    """Stream a large collection to ``stream`` one v5 segment at a time.

    Each :meth:`write` encodes one batch — a value of the declared collection
    type — as one root segment, so peak memory is one batch plus its aliased
    containers, never the whole collection. The header is written on
    construction and :meth:`close` appends the terminator plus (by default)
    the paging index and footer, so the output is append-only end to end.
    Usable as a context manager; :meth:`close` is idempotent.

    Where the segments fall is the caller's choice here — a geometry of its
    own. A stored collection is written through :class:`Beast2ElementWriter`,
    which cuts where the content-defined rule says.

    The resulting blob decodes through the ordinary entry points
    (``decode_beast2_with_header_for`` merges every segment) or segment by
    segment via :func:`iter_beast2_segments_for`.
    """

    def __init__(self, collection_type, stream, *, codec: str = "deflate",
                 self_contained: bool = True, index: bool = True,
                 parallel: bool = False):
        _check_segmented(collection_type)
        self._core = _Beast2WriterCore(collection_type, codec, self_contained, index)
        # Frame deflates on east-c's worker pool (issue #763): the bytes are
        # identical, but ``write`` then hands the stream only the frames
        # already done, and ``close`` the rest.
        if parallel:
            self._core.set_parallel(True)
        self._stream = stream
        self._closed = False
        self.segments = 0
        stream.write(self._core.take())

    def write(self, batch) -> None:
        """Encode ``batch`` (a value of the declared type) as one segment.

        Empty batches are skipped — a segment count is never zero, so the
        stream terminator stays unambiguous.
        """
        if self._closed:
            raise ValueError("write() after close()")
        if not len(batch):
            return
        self._core.write(batch)
        self.segments += 1
        self._stream.write(self._core.take())

    def close(self) -> None:
        """Write the terminator (and index + footer). Idempotent."""
        if not self._closed:
            self._closed = True
            self._core.finish()
            self._stream.write(self._core.take())

    def __enter__(self) -> Beast2Writer:
        return self

    def __exit__(self, exc_type, *exc) -> None:
        if exc_type is not None:
            # The stream is already failed or abandoned mid-write; finishing
            # would raise again and MASK the original error. Mark closed and
            # let it propagate — the output is incomplete either way.
            self._closed = True
            return
        self.close()


class Beast2ElementWriter:
    """Write a collection to ``stream`` one element at a time, as the
    canonical blob for its value.

    Elements go in in canonical order — a Set's elements and a Dict's keys
    ascending strictly in East order, an Array's in its own order — and
    segments come out wherever the content-defined cut rule places them. Each
    element is encoded as it arrives with aliasing scoped to itself, so the
    blob is a function of the value: this runtime, east-c and TypeScript
    write the same bytes for it, however its elements were produced. Memory
    is one open segment. The blob is always self-contained and indexed.

    An element is at most 64 MiB (67,108,864 bytes) of that encoding, before
    compression, a Dict's key and value together. A longer one is refused by
    every runtime's writer, by its key in a Dict, and the writer goes on as if
    it had not been given.

    East-c's writer (the east-c CLI's and the emit sink's) does every byte of
    it. Usable as a context manager; :meth:`close` is idempotent.
    """

    def __init__(self, collection_type, stream, *, codec: str = "deflate",
                 parallel: bool = False):
        _check_segmented(collection_type)
        self._core = _Beast2ElementWriterCore(collection_type, codec)
        # Frame deflates on east-c's worker pool (issue #763); where the
        # segments fall never depends on it.
        if parallel:
            self._core.set_parallel(True)
        self._stream = stream
        self._closed = False
        stream.write(self._core.take())

    @property
    def segments(self) -> int:
        """Segments closed so far; the open one is not counted until it
        closes."""
        return self._core.segments()

    def add(self, element) -> None:
        """Add one element — for a Dict, a ``(key, value)`` pair. A Set
        element or Dict key that does not ascend strictly from the last is
        refused, and an element that fails to encode, or is longer than 64 MiB,
        leaves the writer as it was."""
        if self._closed:
            raise ValueError("add() after close()")
        self._core.add(element)
        self._stream.write(self._core.take())

    def add_all(self, batch) -> None:
        """Add every element of ``batch`` — a value of the declared
        collection type — in its order, as :meth:`add` would one by one. The
        loop runs in east-c."""
        if self._closed:
            raise ValueError("add_all() after close()")
        self._core.add_all(batch)
        self._stream.write(self._core.take())

    def close(self) -> None:
        """Write the open segment, then the terminator, index and footer.
        Idempotent."""
        if not self._closed:
            self._closed = True
            self._core.finish()
            self._stream.write(self._core.take())

    def __enter__(self) -> Beast2ElementWriter:
        return self

    def __exit__(self, exc_type, *exc) -> None:
        if exc_type is not None:
            # Same contract as Beast2Writer.__exit__: never mask the
            # in-flight error with a finish failure.
            self._closed = True
            return
        self.close()


#: The elements a sorted run holds before it closes (pairs, for a Dict), and
#: the bytes of their canonical encoding — keys and values both. Platform
#: constants, not settings: where a run closes decides how a repeated key's
#: values group before they fold, which for a fold over floats decides the
#: output's bytes. Mirrors east-c's ``EAST_BEAST2_RUN_MAX_*`` and TypeScript's
#: ``RUN_MAX_*``.
RUN_MAX_COUNT = 131_072
RUN_MAX_BYTES = 64 * 1024 * 1024

#: The keys a fold table holds, and the bytes of their canonical encoding,
#: before a new key spills it (v5/SPEC.md, "Folding as added"). Constants of
#: the format, as the run caps are. Mirrors east-c's
#: ``EAST_BEAST2_FOLD_TABLE_MAX_*`` and TypeScript's ``FOLD_TABLE_MAX_*``.
FOLD_TABLE_MAX_KEYS = 65_536
FOLD_TABLE_MAX_KEY_BYTES = 16 * 1024 * 1024


class Beast2RunSorter:
    """Sort a Set's or Dict's elements, given in any order, into sorted
    canonical runs.

    Each element is encoded as it is added, so what the sorter holds is
    bounded by bytes rather than by what the elements decode to. Once it holds
    :data:`RUN_MAX_COUNT` elements or :data:`RUN_MAX_BYTES` of their encoding,
    the run closes: its elements sort by key, stably, so a key's values stay
    in the order they were added; a key added more than once folds with
    ``merge``, a compiled ``(K, V, V) -> V`` East function (Dict roots), is
    kept once under ``union`` (Set roots), or is refused; and the run is
    written as the canonical blob of its value. Runs are numbered from zero in
    the order they begin, and each goes to the sink ``open_run(run)`` returns
    — anything with ``write(bytes)`` and ``close()``, a file included. A run
    whose keys all come after the last of the run before it goes on with that
    one, so elements added in key order are one run, however many, and a run's
    sink is closed once the run after it begins, or by :meth:`finish`. A key
    that repeats across runs is the merge's to fold.

    A fold whose values do not grow — a ``merge`` over a value type whose
    encoding is bounded (Null, Boolean, Integer, Float, DateTime, and Structs
    and Variants of those), or ``union`` — folds a key's values as they are
    added, in a fold table in front of the open run: an output with few keys
    sorts a few elements rather than every one. The table holds at most
    :data:`FOLD_TABLE_MAX_KEYS` keys and :data:`FOLD_TABLE_MAX_KEY_BYTES` of
    their encoding; a new key past either spills it into the open run, each
    key as one element, and at the first spill a table that absorbed fewer
    than two elements a key steps aside.

    An element is at most 64 MiB, as :class:`Beast2ElementWriter`'s is: a
    longer one is refused as it is added, by its key in a Dict, and values that
    ``merge`` makes too long together as their run is written.

    East-c's sorter does every byte of it, so the runs are the ones east-c
    and TypeScript write for the same elements.
    """

    def __init__(self, collection_type, open_run, *, merge=None, union: bool = False,
                 codec: str = "deflate", parallel: bool = False):
        self._core = _Beast2RunSorterCore(collection_type, open_run, codec, merge, union)
        # Frame deflates on east-c's worker pool (issue #763); the bytes are
        # the inline writer's either way.
        if parallel:
            self._core.set_parallel(True)

    @property
    def runs(self) -> int:
        """Runs begun so far; what is held for the open run begins none until
        a cap or :meth:`finish` writes it."""
        return self._core.runs()

    def add(self, element) -> None:
        """Add one element — for a Dict, a ``(key, value)`` pair. An element
        that fails to encode, is longer than 64 MiB, or whose fold in the fold
        table fails, leaves the sorter as it was; a spill or a run that fails
        as it is written — a key added twice without a fold, the merge
        function's error, values folded into an element of more than 64 MiB,
        the sink's error — ends the sorter."""
        self._core.add(element)

    def finish(self) -> None:
        """Spill the fold table, and write the open run, if it holds
        anything. Idempotent."""
        self._core.finish()


def encode_beast2_v5_for(collection_or_value_type, *, codec: str = "deflate",
                         index: bool = False):
    """Curried whole-value v5 encoder: ``encode(value) -> bytes``.

    Any root type is accepted; ``index=True`` additionally writes the paging
    index + footer for Array/Set/Dict roots. Decode with the ordinary
    ``decode_beast2_with_header_for`` (entry points dispatch on the magic).
    """

    def encode(value) -> bytes:
        return _encode_beast2_v5(collection_or_value_type, value, codec, index)

    return encode


def encode_beast2_segments_for(collection_type, *, codec: str = "deflate",
                               self_contained: bool = True, index: bool = True):
    """Curried batch encoder: ``encode(batches) -> bytes``.

    ``batches`` is an iterable of values of the declared collection type; each
    non-empty batch becomes one segment — a geometry of the caller's own,
    where :func:`encode_beast2_paged_for` writes the canonical one. The
    in-memory convenience form of :class:`Beast2Writer` — use the writer to
    stream to a file.
    """
    _check_segmented(collection_type)

    def encode(batches: Iterable) -> bytes:
        import io

        buf = io.BytesIO()
        with Beast2Writer(collection_type, buf, codec=codec,
                          self_contained=self_contained, index=index) as writer:
            for batch in batches:
                writer.write(batch)
        return buf.getvalue()

    return encode


#: The content-defined cut rule's bounds. Counts are elements (pairs for a
#: Dict) and sizes logical bytes — the canonical encoding before compression,
#: which per-element aliasing makes a function of the element alone. A
#: segment's hash is consulted once it holds the minimum count or bytes; the
#: threshold makes a segment about the target count of narrow elements or
#: the target bytes of wide ones; one at the maximum count or bytes always
#: closes. Mirrors east-c's ``EAST_BEAST2_SEGMENT_*`` and TypeScript's
#: ``SEGMENT_*`` — the rule is wire state, so a change to one is a change to
#: all three and to the rule id a segment manifest records.
SEGMENT_MIN_COUNT = 256
SEGMENT_TARGET_COUNT = 1024
SEGMENT_MAX_COUNT = 4096
SEGMENT_MIN_BYTES = 64 * 1024
SEGMENT_TARGET_BYTES = 1024 * 1024
SEGMENT_MAX_BYTES = 8 * 1024 * 1024

#: The rule ids a segment manifest records: a Set or Dict hashes each key's
#: fence bytes, an Array each element's canonical bytes.
SEGMENT_RULE_KEYED = "cdc/keyed/fnv1a-fmix32/256-1024-4096/64K-1M-8M/2"
SEGMENT_RULE_ARRAY = "cdc/array/fnv1a-fmix32/256-1024-4096/64K-1M-8M/2"


def encode_beast2_paged_for(collection_type, *, codec: str = "deflate"):
    """Curried paged encoder: ``encode(value) -> bytes``.

    Writes one whole collection value as a segmented, self-contained,
    **indexed** v5 blob — the write-side sibling of
    :func:`open_beast2_pages_for`, and the Python mirror of TypeScript's
    ``encodeBeast2PagedFor``. The segments fall where the content-defined cut
    rule places them, so the bytes are a function of the value: this runtime,
    east-c and TypeScript write the same blob for it — which is what makes two
    equal values share their segment objects, and a one-row edit re-cut the
    segments around it. East-c's writer does the whole encode, and refuses an
    element of more than 64 MiB, as :class:`Beast2ElementWriter` does.
    """
    _check_segmented(collection_type)

    def encode(value) -> bytes:
        return _encode_beast2_paged(collection_type, value, codec)

    return encode


def iter_beast2_segments_for(collection_type, options: Beast2DecodeOptions | None = None):
    """Curried streaming decoder: ``segments(source)`` yields one decoded
    collection per v5 root segment, in stream order, with O(segment) decoded
    memory — the caller merges (or processes each batch and drops it).

    ``source`` is ``bytes``, ``bytearray``, ``memoryview``, an ``mmap``, or a
    readable binary stream (streams are read fully into memory first; pass an
    ``mmap`` for large files to keep resident memory at one segment).
    """
    del options  # decoded functions are compiled by east-c's own registries
    _check_segmented(collection_type)

    def segments(source) -> Iterator:
        core = _Beast2ReaderCore(collection_type, _as_buffer(source))
        while True:
            segment = core.next()
            if segment is None:
                return
            yield segment

    return segments


def _as_buffer(source):
    """Normalize a source to a buffer-protocol object east-c can borrow.

    Anything exposing the buffer protocol — bytes, bytearray, memoryview, an
    ``mmap`` — passes through untouched, so east-c borrows it zero-copy and an
    mmap keeps resident memory at one segment. Only genuine streams (a
    ``read`` method and no buffer) are read fully into memory.

    The buffer check must come first: ``mmap`` also has ``read()``, and taking
    the stream branch would both copy the whole file into RAM and advance the
    mmap's file position, so a second call on the same object saw empty bytes.
    """
    if isinstance(source, (bytes, bytearray, memoryview)):
        return source
    try:
        memoryview(source)
    except TypeError:
        pass
    else:
        return source
    if hasattr(source, "read"):
        return source.read()
    return source


def read_beast2_index(collection_type, source) -> tuple[int, int] | None:
    """Return ``(segment_count, element_count)`` from a v5 blob's trailing
    index, or ``None`` when the blob carries no index. ``element_count`` is
    exact for every root kind — Set/Dict segments are disjoint ranges of the
    canonical value, so counts never overlap."""
    core = _Beast2ReaderCore(collection_type, _as_buffer(source))
    return core.counts()


class Beast2Pages:
    """Random access over an indexed, self-contained v5 collection blob.

    The index is read once on construction, so :attr:`element_count` and
    :attr:`counts` are O(1); :meth:`segment` seeks to and decodes exactly one
    segment, and :meth:`element` decodes only the segment owning a row.

    Requires a blob written with the index enabled (:class:`Beast2Writer`'s
    default). Random access *additionally* requires self-contained segments —
    :attr:`self_contained` reports the flag, and :meth:`segment` refuses rather
    than returning values whose cross-segment backrefs cannot be resolved.

    The pages object borrows the source bytes: keep them alive and unchanged
    for as long as you call :meth:`segment` / :meth:`element`. Pass an ``mmap``
    for a large file so resident memory stays at one segment.
    """

    def __init__(self, collection_type, source):
        _check_segmented(collection_type)
        self._core = _Beast2PagesCore(collection_type, _as_buffer(source))
        self.segment_count: int = self._core.segment_count()
        """Number of segments in the blob."""
        self.element_count: int = self._core.element_count()
        """Sum of the per-segment counts — exact for every root kind (Set/Dict
        segments are disjoint ranges of the canonical value)."""
        self.self_contained: bool = self._core.self_contained()
        """Whether segments are independently decodable (required to seek)."""
        self.counts: tuple[int, ...] = self._core.counts()
        """Per-segment element (pair) counts, in segment order."""

    def segment(self, i: int):
        """Decode segment ``i`` — one seek, one frame, nothing else read."""
        if i < 0:
            raise IndexError(f"beast2 v5: segment index must not be negative, got {i}")
        return self._core.segment(i)

    def element(self, row: int):
        """Decode the single element at ``row`` (Array roots only)."""
        if row < 0:
            raise IndexError(f"beast2 v5: element index must not be negative, got {row}")
        return self._core.element(row)

    def __len__(self) -> int:
        return self.element_count

    def __getitem__(self, row: int):
        return self.element(row)


def open_beast2_pages_for(collection_type, options: Beast2DecodeOptions | None = None):
    """Curried paging opener: ``open(source) -> Beast2Pages``.

    ``source`` is ``bytes``, ``bytearray``, ``memoryview``, an ``mmap``, or a
    readable binary stream. The east-c counterpart of TypeScript's
    ``openBeast2PagesFor``.
    """
    del options  # decoded functions are compiled by east-c's own registries
    _check_segmented(collection_type)

    def opener(source) -> Beast2Pages:
        return Beast2Pages(collection_type, source)

    return opener


def read_beast2_type(source):
    """The type schema embedded in a self-describing beast2 blob (v4 or v5).

    A v5 (and v4) container always carries its root type; this reads it back
    without decoding any value, so tooling can inspect exports it knows
    nothing about — and loaders can be regenerated from artifacts alone.

    Args:
        source: A path, or any buffer (``bytes``, ``bytearray``,
            ``memoryview``, an ``mmap``).

    Returns:
        The blob's root type, as the ordinary python type descriptor.
    """
    if isinstance(source, (str, os.PathLike)):
        path = os.fspath(source)
        with open(path, "rb") as f:
            if os.fstat(f.fileno()).st_size == 0:
                raise ValueError(f"{path}: Data too short for Beast2 format: 0 bytes")
            with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
                try:
                    return _beast2_read_type(mm)
                except ValueError as exc:
                    raise ValueError(f"{path}: {exc}") from None
    return _beast2_read_type(_as_buffer(source))


# ── Managed file interface (issue #481 W1) ────────────────────────────────
#
# Path + East type in, East values out: `Beast2File` owns the fd + mmap and
# east-c does every byte-level operation, so user code never touches buffers,
# iterators, or batch sizes. The read surface mirrors the corresponding eager
# collection's read surface name-for-name; the write mode cuts whatever it is
# handed into the canonical segments.
#
# The compute family (issue #481 W4) runs every remaining eager read method
# as a segment fold: each decoded segment executes the ordinary eager method
# — compiled functions and captured callbacks run inside east-c per segment exactly as
# in memory — and the partials combine through east-c containers in stream
# order. Order-dependent folds thread ONE accumulator (and grouped folds
# seed each segment's init from the running per-group accumulators), so
# results match load() exactly, float ordering included. Array ``(el, idx)``
# callbacks see GLOBAL row indices.


def _shift_idx(fn, base):
    """Rebase an Array element body so a ``(b, el, idx)`` form sees global
    row indices while folding one segment at a time. Bodies without the
    index (and the first segment) pass through untouched, preserving
    compiled-function passthrough; the arity decision is made once, as in
    the eager wrappers."""
    from east.types.values.collections import _callback_arity

    if fn is None or base == 0 or _callback_arity(fn, 1) < 2:
        return fn
    return lambda b, el, i: fn(b, el, base + i)


def _shift_acc_idx(fn, base):
    """`_shift_idx` for fold-shaped ``(b, acc, el, idx)`` bodies."""
    from east.types.values.collections import _callback_arity

    if base == 0 or _callback_arity(fn, 2) < 3:
        return fn
    return lambda b, acc, el, i: fn(b, acc, el, base + i)


def _merge_partial(acc, part, combine) -> None:
    """Fold one segment's partial dict into the running result, in place.

    Shared keys resolve through ``combine(existing, incoming[, key])`` one
    key at a time — left-associative in stream order, so an associative
    combine reproduces the eager element-order result — and the disjoint
    remainder crosses in one native bulk update. ``combine=None`` raises
    East's duplicate-key error, exactly like the eager builders.
    """
    shared = acc.keys().intersection(part.keys())
    if len(shared):
        if combine is None:
            from east.runtime.errors import EastError
            from east.serialization.east_printer import print_east

            k0 = next(iter(shared))
            printed = k0 if isinstance(k0, str) else print_east(k0, acc.key_type)
            raise EastError(f"Cannot insert duplicate key {printed} into dict", [])
        for k in shared:
            acc.insert_or_update(k, part[k], combine)
            part.delete(k)
    if len(part):
        keys = part.to_array(lambda _b, _v, k: k, out=acc.key_type)
        values = part.to_array(lambda _b, v: v, out=acc.value_type)
        acc.update_many(keys, values)


def _append_disjoint(acc, part) -> None:
    """Append one segment's partial dict to the running result, in place,
    where the partials are keyed by the segments' own keys: the segments are
    disjoint ascending key ranges, verified as they are read, so no key can
    collide and none is looked for — one native bulk update, where
    :func:`_merge_partial` would gather every key the result holds to find
    none shared, at each segment."""
    if len(part):
        keys = part.to_array(lambda _b, _v, k: k, out=acc.key_type)
        values = part.to_array(lambda _b, v: v, out=acc.value_type)
        acc.update_many(keys, values)


def _inner_dict_merge(value_type, combine):
    """The ``group_to_dicts`` cross-segment merge, precompiled: two groups'
    inner dicts union, shared inner keys resolving through ``combine`` — or
    through the native duplicate-key error function, the eager builders'
    message. Built once per operation, when the first merge knows the inner
    dict type."""
    from east.expression import _error_combine_function, function

    ikt = value_type.value["key"]
    ivt = value_type.value["value"]
    on_shared = combine if combine is not None else _error_combine_function(
        ivt, ikt, "Cannot insert duplicate key ", " into dict")
    return function([value_type, value_type], value_type,
                    lambda _b, x, y: x.union(y, on_shared))


class Beast2File:
    """Managed read access to one beast2 v5 collection file.

    Opened by :func:`open_beast2_file`, which returns the root-kind flavor
    (:class:`Beast2ArrayFile`, :class:`Beast2DictFile`, :class:`Beast2SetFile`)
    — each a SUBCLASS of its eager collection class (``EastArray`` /
    ``EastDict`` / ``EastSet``), so the file IS a first-class, read-only
    East collection value (#560): it answers ``isinstance``/``type_of``,
    feeds every eager method (the streamed compute family below at one
    segment of decoded memory; anything else through ordinary iteration),
    binds into East functions by reference (``East.function(...).bind(file)`` — keyed
    reads inside the compiled body answer from the pager, one frame per
    hit/miss), and passes straight into compiled function calls. Mutation
    raises. The file is mmapped — bytes enter the OS page cache per
    accessed frame and are never resident as process memory; only decoded
    segments are. A scan holds the one it walks. Keyed and row reads keep
    theirs in a cache of up to 256 MiB of decoded weight per file
    (``EAST_PAGED_CACHE_BYTES`` tunes it), which a scan never evicts, and
    reads in key order keep about two, where none lands more than two segments
    past the last; what they return is frozen, since the cache serves the same
    segment to the reads after them (#1129; ``v5/SPEC.md``, "The pager's
    cache").

    Every access decodes at most one segment unless documented otherwise
    (``load()`` decodes them all — into one collection, still one segment of
    input-side memory at a time). Close via ``with`` or :meth:`close`.
    """

    def __init__(self, path, collection_type=None, project=None):
        self.path = os.fspath(path)
        """The opened file's path."""
        self._file = open(self.path, "rb")  # noqa: SIM115 — the file object owns the handle
        self._mm: mmap.mmap | None = None
        self._pages: Beast2Pages | None = None
        self._lazy = None
        self._projection: Any = None
        self._proj_cache: dict[str, Any] = {}
        # Each inferred projection's narrowings, by the projection's id (the
        # cache keeps it alive): what its segment streams admit (#1316).
        self._proj_narrowed: dict[int, dict] = {}
        try:
            size = os.fstat(self._file.fileno()).st_size
            if size < 8:
                raise ValueError(f"Data too short for Beast2 format: {size} bytes")
            self._mm = mmap.mmap(self._file.fileno(), 0, access=mmap.ACCESS_READ)
            head = bytes(self._mm[:8])
            if head == BEAST2_V4_MAGIC:
                raise ValueError(
                    "open_beast2_file needs a v5 blob; this is a v4 container — "
                    "decode_beast2_with_header_for still decodes v4 whole, or "
                    "re-encode with version 5 for paged access"
                )
            if head != BEAST2_V5_MAGIC:
                raise ValueError("open_beast2_file: not a beast2 v5 container")
            self.wire_type = _beast2_read_type(self._mm)
            """The root type the file itself declares in its header."""
            if collection_type is not None and collection_type != self.wire_type:
                from east.serialization.east_printer import print_type

                raise ValueError(
                    "open_beast2_file: declared type does not match the file — "
                    f"declared {print_type(collection_type)}, the file carries "
                    f"{print_type(self.wire_type)}"
                )
            self.collection_type = collection_type if collection_type is not None else self.wire_type
            """The root collection type reads decode with — the wire type when
            none was declared, the projected subset under ``project=``."""
            if project is not None:
                # The explicit projection (#599): `project` must be a subset
                # of the WIRE type (validation names the offending field);
                # the declared type, when given, keeps its exact meaning and
                # was validated against the wire above.
                _check_segmented(project)
                projection = _Beast2Projection(self.wire_type, project)
                if not projection.is_identity():
                    self._projection = projection
                    self.collection_type = project
            _check_segmented(self.collection_type)
            try:
                # The pager decodes by walking the WIRE bytes; the projection
                # (when set) narrows what materializes.
                self._pages = Beast2Pages(self.wire_type, self._mm)
            except RuntimeError as exc:
                # An index-less v5 blob degrades to stream-only access
                # (segments()/load()); anything else is a real error.
                if "no index" not in str(exc):
                    raise
            if self._pages is not None and self._projection is not None:
                self._pages._core.set_projection(self._projection)
            if self._pages is not None and self._pages.self_contained \
                    and self._projection is None:
                # The pager-backed C VALUE behind the function-bind and
                # compiled-argument seams (#560): a borrowed view over the
                # mmap (no byte copy), opened FROZEN so a compiled body's
                # mutating builtins refuse with the uniform cross-runtime
                # error rather than mutating a hidden hydrated copy. None
                # when the element shape is gated (Ref/function values) —
                # those seams then fall back to the eager conversion.
                from east.runtime._compiler_eastc import open_paged_value_view

                self._lazy = open_paged_value_view(self.collection_type, self._mm,
                                                   frozen=True)
        except BaseException:
            self.close()
            raise

    @property
    def _east_c_paged(self):
        """The lazy C value's pointer — the by-pointer pass-through seam the
        compiled-call and ``bind`` argument conversions read (#505/#560)."""
        if self._lazy is None:
            raise AttributeError("_east_c_paged")
        return self._lazy._east_c_paged

    @property
    def _east_c_paged_type(self):
        if self._lazy is None:
            raise AttributeError("_east_c_paged_type")
        return self._lazy._east_c_paged_type

    # ----- lifecycle -------------------------------------------------------

    @property
    def closed(self) -> bool:
        """Whether :meth:`close` has run."""
        return self._mm is None and self._pages is None

    def close(self) -> None:
        """Release the lazy value, the pager, the mapping, and the file.
        Idempotent.

        A file whose lazy value is still bound into a function or compiled
        call DEFERS instead: the call returns with the file open (the bound
        function's reads borrow the mapping — closing it would leave the
        native callee reading unmapped memory), and everything releases
        when the last bound reference is collected. Drop the bound functions
        first to close eagerly.

        Raises:
            BufferError: When something still borrows the mapping — an
                unexhausted :meth:`segments` iterator is the usual cause;
                exhaust or drop it first.
        """
        if self._lazy is not None:
            from east.runtime._compiler_eastc import paged_value_ref_count

            if paged_value_ref_count(self._lazy._east_c_paged) > 1:
                return  # deferred: a bind still reads through the mapping
            self._lazy = None
        self._pages = None
        if self._mm is not None:
            try:
                self._mm.close()
            except BufferError:
                raise BufferError(
                    "Beast2File.close(): live readers still borrow the mapping "
                    "(an unexhausted segments() iterator?) — exhaust or drop "
                    "them first"
                ) from None
            self._mm = None
        if not self._file.closed:
            self._file.close()

    def __enter__(self) -> Beast2File:
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def _check_open(self) -> None:
        if self._mm is None:
            raise ValueError(f"I/O operation on closed Beast2File {self.path!r}")

    def _require_pages(self) -> Beast2Pages:
        self._check_open()
        if self._pages is None:
            raise RuntimeError(
                "beast2 v5: blob carries no index — random access needs one "
                "(write with the index enabled, the default)"
            )
        return self._pages

    def __repr__(self) -> str:
        # NOT the eager collections' element dump — a file can hold millions
        # of rows, and a debugger repr must never decode them all.
        state = "closed" if self.closed else (
            f"{self._pages.element_count} elements" if self._pages is not None
            else "no index")
        return f"<{type(self).__name__} {self.path!r} ({state})>"

    # ----- file-only members (every root kind) -----------------------------

    @property
    def indexed(self) -> bool:
        """Whether the blob carries the trailing paging index."""
        return self._pages is not None

    @property
    def segment_count(self) -> int:
        """Number of segments (requires the index)."""
        return self._require_pages().segment_count

    @property
    def self_contained(self) -> bool:
        """Whether segments decode independently (requires the index)."""
        return self._require_pages().self_contained

    def _iter_segments(self, project=None):
        """Yield one decoded collection per segment, in stream order.

        O(one segment) of decoded memory; process each batch with the native
        eager methods rather than iterating its elements from python.
        ``project`` is a per-operation column projection inferred from the
        operation's callbacks (#599): each segment then decodes narrow (and
        uncached); a segment whose aliasing crosses the projection boundary
        falls back to a whole decode of just that segment — sound here
        because only operations whose every element use flows through the
        callbacks infer a projection, and those observe the same fields
        either way. While the stream runs, a call the callbacks make may hand
        a function the narrow rows it yields (``narrowed_rows``).
        """
        self._check_open()
        counters = _counters()
        if project is not None and self._pages is not None and self._pages.self_contained:
            from east.expression.project import narrowed_rows

            core = self._pages._core
            with narrowed_rows(self._proj_narrowed.get(id(project))):
                for i in range(self._pages.segment_count):
                    try:
                        seg = core.segment_projected(i, project)
                        counters["beast2_segments_projected"] += 1
                    except Beast2ProjectionAlias:
                        counters["beast2_projection_alias_fallback"] += 1
                        seg = core.segment(i)
                    yield seg
            return
        # The sequential reader walks the WIRE bytes; the file's explicit
        # projection (project=) rides it so every stream consumer sees the
        # projected shape.
        core = _Beast2ReaderCore(self.wire_type, self._mm, self._projection)
        key = "beast2_segments_projected" if self._projection is not None \
            else "beast2_segments_whole"
        try:
            while True:
                segment = core.next()
                if segment is None:
                    return
                counters[key] += 1
                yield segment
        finally:
            del core

    def segments(self):
        """Deprecated alias for the internal segment stream (issue #560).

        The file IS its collection value now — reach for the eager methods
        (which stream segments internally), keyed reads, or ``load()``;
        per-segment batch processing that genuinely needs the raw stream can
        keep using this during migration.
        """
        import warnings

        warnings.warn(
            "Beast2File.segments() is deprecated: the file is a first-class "
            "collection value — use its eager methods, keyed reads, or "
            "load(). See issue #560.",
            DeprecationWarning,
            stacklevel=2,
        )
        return self._iter_segments()

    def load(self):
        """Decode the whole collection, entirely inside east-c.

        The mmap is borrowed zero-copy, so input-side memory stays at one
        inflated segment regardless of file size; the returned collection is
        the only O(value) allocation. Under ``project=`` only the projected
        fields materialize — segments stream through the projection and
        merge, so input-side memory is still one segment.
        """
        self._check_open()
        if self._projection is None:
            return decode_beast2_with_header_for(self.collection_type)(self._mm)
        from east.types.values.collections import EastArray, EastDict, EastSet

        kind = self.collection_type.type
        if kind == "Array":
            out: Any = EastArray(self.collection_type.value, [])
            for segment in self._iter_segments():
                out.extend(segment)
            return out
        if kind == "Set":
            out = EastSet(self.collection_type.value)
            for segment in self._iter_segments():
                out.union_in_place(segment)
            return out
        kt = self.collection_type.value["key"]
        vt = self.collection_type.value["value"]
        out = EastDict(kt, vt)
        for segment in self._iter_segments():
            keys = segment.to_array(lambda _b, _v, k: k, out=kt)
            values = segment.to_array(lambda _b, v: v, out=vt)
            out.update_many(keys, values)
        return out

    def _project(self, *specs):
        """Infer a per-operation column projection from the callbacks (#599).

        Each spec names how one callback consumes the row — the projectable
        unit is the Array ELEMENT or the Dict VALUE (Set elements are keys
        and never project):

        - ``("el", fn)`` — Array element body ``fn(b, el[, idx])``;
        - ``("acc_el", fn, acc_type)`` — fold-shaped ``fn(b, acc, el[, idx])``;
        - ``("kv", fn)`` — Dict body ``fn(b, v[, k])`` (the TypeScript order);
        - ``("acc_kv", fn, acc_type)`` — ``fn(b, acc, v[, k])``;
        - ``("whole",)`` — the operation embeds the row whole (no inference,
          counted as declined);
        - ``("fields", names)`` — an explicit top-level field list
          (``to_columns``; ``[]`` reads nothing of the row).

        Returns ``(projection | None, [exec_fn per spec])`` — the exec fns
        replace the originals (a compiled East function substitutes a re-trace
        wrapper, since its wide native form cannot run against narrow rows).
        Every decline is counted in ``eager_stats()`` with its reason; a row
        type that is not a struct returns silently (nothing to project).
        """
        fns = [s[1] if len(s) > 1 and callable(s[1]) else None for s in specs]
        kind = self.collection_type.type
        if kind == "Set":
            return None, fns
        row_t = self.collection_type.value if kind == "Array" \
            else self.collection_type.value["value"]
        if getattr(row_t, "type", None) != "Struct":
            return None, fns
        counters = _counters()
        if self._pages is None or not self._pages.self_contained:
            counters["beast2_projection_declined_unpageable"] += 1
            return None, fns
        from east.expression.project import (
            WHOLE_MASK,
            infer_field_mask,
            merge_masks,
            narrow_type_for,
        )

        narrowings: dict = {}
        from east.types.types import ArrayType, DictType, IntegerType
        from east.types.values.collections import _callback_arity

        key_t = self.collection_type.value["key"] if kind == "Dict" else None
        mask: Any = {}
        out_fns = list(fns)
        for idx, spec in enumerate(specs):
            skind = spec[0]
            if skind == "whole":
                counters["beast2_projection_declined_escape"] += 1
                return None, fns
            if skind == "fields":
                for name in spec[1]:
                    mask = merge_masks(mask, {name: WHOLE_MASK})
                continue
            fn = spec[1]
            if fn is None:
                # No callback means the operation consumes the row itself.
                counters["beast2_projection_declined_escape"] += 1
                return None, fns
            if skind == "el":
                param_types = [row_t, IntegerType] if _callback_arity(fn, 1) >= 2 else [row_t]
                elem_pos = 0
            elif skind == "kv":
                param_types = [row_t, key_t] if _callback_arity(fn, 1) >= 2 else [row_t]
                elem_pos = 0
            elif skind == "acc_el":
                acc_t = spec[2]
                if acc_t is None:
                    counters["beast2_projection_declined_untraceable"] += 1
                    return None, fns
                param_types = [acc_t, row_t, IntegerType] \
                    if _callback_arity(fn, 2) >= 3 else [acc_t, row_t]
                elem_pos = 1
            else:  # "acc_kv"
                acc_t = spec[2]
                if acc_t is None:
                    counters["beast2_projection_declined_untraceable"] += 1
                    return None, fns
                param_types = [acc_t, row_t, key_t] \
                    if _callback_arity(fn, 2) >= 3 else [acc_t, row_t]
                elem_pos = 1
            fn_mask, exec_fn, reason = infer_field_mask(fn, param_types, elem_pos)
            if reason is not None:
                counters[f"beast2_projection_declined_{reason}"] += 1
                return None, fns
            if fn_mask is WHOLE_MASK:
                counters["beast2_projection_declined_escape"] += 1
                return None, fns
            mask = merge_masks(mask, fn_mask)
            out_fns[idx] = exec_fn
        if mask is WHOLE_MASK:
            counters["beast2_projection_declined_escape"] += 1
            return None, fns
        narrow_row = narrow_type_for(row_t, mask, narrowings)
        if narrow_row == row_t:
            return None, fns  # every field read: nothing to skip, no cliff
        narrow_root = ArrayType(narrow_row) if kind == "Array" else DictType(key_t, narrow_row)
        from east.expression.nodes import _type_key

        cache_key = _type_key(narrow_root)
        proj = self._proj_cache.get(cache_key)
        if proj is None:
            try:
                # Plans build against the WIRE type — under an explicit
                # project= the inferred subset narrows within it.
                proj = _Beast2Projection(self.wire_type, narrow_root)
            except ValueError:
                # A shape the plan refuses to skip (a projected-away
                # function-typed field): decode whole instead.
                counters["beast2_projection_declined_shape"] += 1
                return None, fns
            self._proj_cache[cache_key] = proj
            self._proj_narrowed[id(proj)] = narrowings
        return proj, out_fns

    def __len__(self) -> int:
        """Element count from the index, O(1) — exact for every root kind
        (Set/Dict segments are disjoint ranges of the canonical value; keyed
        reads verify the boundaries they land on).
        """
        return self._require_pages().element_count

    def _segment(self, i: int):
        return self._require_pages().segment(i)

    def _segment_starts(self) -> list[int]:
        starts = [0]
        for c in self._require_pages().counts:
            starts.append(starts[-1] + c)
        return starts

    def _key_range(self, from_end, to_end):
        """A key range of a Set or Dict file (#1616): a read-only East value
        of the file's kind over the same open file.

        ``from_end`` and ``to_end`` are the range's two ends as the pager
        takes them — ``None`` for an end left out, or ``(value, type, past)``
        (:func:`_file_range_end`, :func:`_file_prefix_ends`).

        Where the file holds a lazily opened value — its segments decode on
        their own and no ``project=`` narrows them — the range is a view of
        it the pager serves: making it reads nothing, its size places its two
        ends, a keyed read tests its bounds first, and iterating it reads its
        segments, each once; any other method decodes its own rows and runs
        on those. The view holds the file's bytes, so :meth:`close` defers
        while one lives, as it does for a function the file is bound into.

        Otherwise the file's own pager reads the rows as it is made, as a view
        reads them: placed by the keys as the wire holds them, so the same
        under a projection, and the segments they span read once each — the
        two its ends land in through the cache, those between them fresh —
        into one collection. Either way the range refuses a change at any
        depth, as the file does.
        """
        pages = self._require_pages()
        if self._lazy is not None:
            view = _paged_range_view(self._lazy._east_c_paged, self.collection_type,
                                     from_end, to_end)
            if view is not None:
                return view
        return pages._core.range_rows(from_end, to_end)

    def _end_key(self, greatest: bool):
        """The least key of a Set or Dict file, or the greatest, as an
        Option: ``none`` for a file that holds nothing. The least is the first
        segment's fence, which decodes no segment; the greatest is read from
        the last segment and no other. The same under ``project=``, whose
        keys are whole."""
        from east.types.construct import none as _none
        from east.types.construct import some as _some

        found, key = self._require_pages()._core.end_key(greatest)
        return _some(key) if found else _none

    def _disjoint_segments(self, project=None):
        """Yield decoded segments under the keyed-read disjointness contract
        (Set/Dict compute streams) — east-c verifies the fences ascend and
        each segment's greatest key stays below the next fence, so a
        cross-segment fold sees exactly what a whole-value decode would.
        ``project`` narrows each decode per operation (#599); keys stay
        whole (they order the container), so the disjointness checks are
        unchanged, and an alias crossing the projection boundary falls back
        to that one segment's whole decode. While a projected stream runs, a
        call the callbacks make may hand a function the narrow values it
        yields (``narrowed_rows``)."""
        pages = self._require_pages()
        core = pages._core
        counters = _counters()
        if project is not None:
            from east.expression.project import narrowed_rows

            with narrowed_rows(self._proj_narrowed.get(id(project))):
                for i in range(pages.segment_count):
                    try:
                        seg = core.segment_disjoint_projected(i, project)
                        counters["beast2_segments_projected"] += 1
                    except Beast2ProjectionAlias:
                        counters["beast2_projection_alias_fallback"] += 1
                        seg = core.segment_disjoint(i)
                    yield seg
            return
        key = "beast2_segments_projected" if self._projection is not None \
            else "beast2_segments_whole"
        for i in range(pages.segment_count):
            counters[key] += 1
            yield core.segment_disjoint(i)


def _file_range_end(name: str, key_type, bound):
    """One end of a file's key range as the pager takes it: ``None`` for an
    end left out, or ``(value, type, False)`` — the bound coerced to its type,
    the key's type cut short to what is written, and the end the first key at
    or past it. A bound that is no leading part of the key raises
    ``EastTypeError`` in the words every runtime refuses it in."""
    if bound is None:
        return None
    from east.types.values.collections import _eager_bound

    bound_type, value = _eager_bound(name, key_type, bound)
    return (value, bound_type, False)


def _file_prefix_ends(key_type, fields):
    """A file's prefix as the pager takes its two ends: from the first key at
    ``fields`` up to the first key past it. A prefix is always written, so
    ``fields`` of ``None`` is refused, as the eager ``prefix`` refuses it,
    and never read as an end left out; so is one that is no leading part of
    a struct key, or any prefix of a key that is not a struct."""
    from east.types.values.collections import _eager_bound

    bound_type, value = _eager_bound("prefix", key_type, fields)
    return (value, bound_type, False), (value, bound_type, True)


def _traced_bound_refusal(name: str) -> Exception:
    """The refusal of a bound written in a function's body on a file's
    ``range`` or ``prefix``: the eager collection's own method would lift the
    file into the function as a constant — every row of it, read as the body
    is built. A body reads a file's range through the file passed to it, which
    the pager serves."""
    from east.expression.errors import ExpressionError

    return ExpressionError(
        f"a {name} of a beast2 file takes values as its bounds: one written in a "
        "function's body would copy every row of the file into the function. Pass "
        "the file to the function — East.function(...).bind(file) — and take the "
        f"{name} of its parameter, which the file's pager serves")


def _refuse_mutation(name: str):
    """A mutator stub for the file-backed collection classes: the file is a
    read-only VIEW, so every in-place operation the eager base class offers
    must refuse — silently mutating a temporary in-memory conversion (what
    the inherited method would do) is the failure mode this prevents."""

    def refuse(_self, *_args, **_kwargs):
        from east.runtime.errors import EastError

        raise EastError(
            f"cannot mutate a beast2 file-backed collection ({name}) — it is "
            "a read-only view of the file; load() a mutable in-memory copy "
            "first",
            [],
        )

    refuse.__name__ = name
    refuse.__qualname__ = f"Beast2File.{name}"
    refuse.__doc__ = (
        "Refused: a beast2 file is a read-only view of its file (issue #560); "
        "``load()`` a mutable in-memory copy to mutate."
    )
    return refuse


class Beast2ArrayFile(Beast2File, EastArray):
    """A beast2 v5 Array file: a first-class, read-only ``EastArray`` value
    mirroring the eager read surface (#560). Mutators raise; methods without
    a segment-streamed override here run the inherited eager path through
    ordinary iteration."""

    @property
    def element_type(self):
        """The array's element type."""
        return self.collection_type.value

    def has(self, index: int) -> bool:
        """Whether ``index`` is within bounds (``0 <= index < len``)."""
        return 0 <= int(index) < len(self)

    def get(self, index: int) -> Any:
        """Element at ``index``; a bad index raises East's bounds error.

        Same contract as ``EastArray.get``: ``0 <= index < len`` or
        ``Array index N out of bounds``. Decodes only the owning segment.
        """
        if not self.has(index):
            from east.runtime.errors import EastError

            raise EastError(f"Array index {int(index)} out of bounds", [])
        return self._require_pages().element(int(index))

    def get_or_default(self, index: int, default: Any) -> Any:
        """Element at ``index``, or ``default`` when out of bounds."""
        return self._require_pages().element(int(index)) if self.has(index) else default

    def try_get(self, index: int):
        """``some(element)`` when ``index`` is in bounds, else ``none``."""
        from east.types.values.primitives import east_null
        from east.types.values.structural import EastVariant

        if self.has(index):
            return EastVariant("some", self._require_pages().element(int(index)))
        return EastVariant("none", east_null)

    def __getitem__(self, index):
        """Pythonic protocol read: negative indexing, ``IndexError`` out of
        bounds, contiguous slices — mirroring the eager array protocol."""
        if isinstance(index, slice):
            start, stop, step = index.indices(len(self))
            if step != 1:
                raise ValueError("Beast2ArrayFile slices are contiguous (step 1)")
            return self.slice(start, stop)
        n = len(self)
        i = int(index)
        if i < 0:
            i += n
        if not 0 <= i < n:
            raise IndexError("array index out of range")
        return self._require_pages().element(i)

    def slice(self, start: int, end: int):
        """New in-memory array of the half-open row range ``[start, end)``.

        Bounds are read exactly as ``EastArray.slice`` reads them — a negative
        one counts back from the end, and one past either end stops there;
        only the covered segments are decoded, one at a time.
        """
        from east.types.values.collections import EastArray

        s, e, _ = slice(int(start), int(end)).indices(len(self))
        out: Any = EastArray(self.element_type, [])
        if e <= s:
            return out
        starts = self._segment_starts()
        for seg_idx in range(len(starts) - 1):
            base, nxt = starts[seg_idx], starts[seg_idx + 1]
            if nxt <= s:
                continue
            if base >= e:
                break
            segment = self._segment(seg_idx)
            out.extend(segment.slice(max(s - base, 0), min(e - base, nxt - base)))
        return out

    def get_keys(self, indices):
        """Gather elements at the given indices, in order, batched.

        Same contract as ``EastArray.get_keys``; the file groups the indices
        by owning segment and decodes each owning segment exactly once.
        """
        from east.types.values.collections import EastArray

        wanted = [int(i) for i in indices]
        n = len(self)
        for i in wanted:
            if not 0 <= i < n:
                from east.runtime.errors import EastError

                raise EastError(f"Array index {i} out of bounds", [])
        starts = self._segment_starts()
        import bisect

        owners = [bisect.bisect_right(starts, i) - 1 for i in wanted]
        cache: dict[int, Any] = {}
        for seg_idx in owners:
            if seg_idx not in cache:
                cache[seg_idx] = self._segment(seg_idx)
        return EastArray(
            self.element_type,
            [cache[o][i - starts[o]] for o, i in zip(owners, wanted, strict=True)],
        )

    def _refuse_projected_find_sorted(self) -> None:
        if self._projection is not None:
            raise RuntimeError(
                "find_sorted needs whole elements — the file is sorted by the "
                "full element, and a projection changes comparisons; open "
                "without project= to search"
            )

    def find_sorted_first(self, target: Any, key: Any = None) -> int:
        """Leftmost insertion index for ``target``, global across segments
        (``EastArray.find_sorted_first`` over the whole file).

        east-c binary-searches the segment *fences* — each segment's first
        element, decoded from a bounded probe of its frame — to pick the
        boundary segment, decodes only that one, and adds its base. Assumes
        the file's rows are sorted, exactly like the eager builtin.
        """
        if key is not None:
            raise ValueError(
                "find_sorted key= projections are not supported on Beast2File — "
                "the file pages by element order; load() the array (or scan "
                "segments()) for projected searches"
            )
        self._refuse_projected_find_sorted()
        return self._require_pages()._core.find_sorted(target, False)

    def find_sorted_last(self, target: Any, key: Any = None) -> int:
        """Rightmost insertion index for ``target``, global across segments
        (``EastArray.find_sorted_last`` over the whole file); same fence
        search and one-segment decode as :meth:`find_sorted_first`.
        """
        if key is not None:
            raise ValueError(
                "find_sorted key= projections are not supported on Beast2File — "
                "the file pages by element order; load() the array (or scan "
                "segments()) for projected searches"
            )
        self._refuse_projected_find_sorted()
        return self._require_pages()._core.find_sorted(target, True)

    def find_sorted_range(self, target: Any, key: Any = None):
        """Half-open ``{start, end}`` span of rows equal to ``target``
        (``EastArray.find_sorted_range`` over the whole file) — both ends via
        the fence search; the boundary segment usually decodes once and the
        second probe hits the pager's segment cache.
        """
        if key is not None:
            raise ValueError(
                "find_sorted key= projections are not supported on Beast2File — "
                "the file pages by element order; load() the array (or scan "
                "segments()) for projected searches"
            )
        self._refuse_projected_find_sorted()
        from east.types.construct import struct
        from east.types.types import IntegerType, StructType

        pages = self._require_pages()
        return struct(
            {"start": pages._core.find_sorted(target, False),
             "end": pages._core.find_sorted(target, True)},
            StructType([("start", IntegerType), ("end", IntegerType)]),
        )

    # ----- Segment-streamed compute (issue #481 W4) ------------------------

    def __iter__(self):
        """Yield elements in row order, one segment resident at a time
        (python-boundary convenience — stream :meth:`segments` for scans)."""
        for segment in self._iter_segments():
            yield from segment

    def map(self, fn: Any, out: Any = None):
        """``EastArray.map`` over the whole file — each segment maps natively
        and the results extend one in-memory array (the output is the
        caller's to hold; the input stays one segment)."""
        from east.types.types import NullType
        from east.types.values.collections import EastArray

        project, (fn,) = self._project(("el", fn))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.map(_shift_idx(fn, base), out=out)
            base += len(segment)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            out if out is not None else NullType, [])

    def filter(self, predicate: Any):
        """``EastArray.filter`` over the whole file, one segment at a time."""
        from east.types.values.collections import EastArray

        self._project(("whole",))  # the result embeds whole elements
        result: Any = EastArray(self.element_type, [])
        base = 0
        for segment in self._iter_segments():
            result.extend(segment.filter(_shift_idx(predicate, base)))
            base += len(segment)
        return result

    def filter_map(self, fn: Any, out: Any = None):
        """``EastArray.filter_map`` over the whole file."""
        from east.types.types import NullType
        from east.types.values.collections import EastArray

        project, (fn,) = self._project(("el", fn))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.filter_map(_shift_idx(fn, base), out=out)
            base += len(segment)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            out if out is not None else NullType, [])

    def first_map(self, fn: Any, out: Any = None):
        """``EastArray.first_map`` — scans segment by segment and stops
        decoding at the first ``some``."""
        from east.types.values.primitives import east_null
        from east.types.values.structural import EastVariant

        project, (fn,) = self._project(("el", fn))
        base = 0
        for segment in self._iter_segments(project):
            hit = segment.first_map(_shift_idx(fn, base), out=out)
            if hit.type == "some":
                return hit
            base += len(segment)
        return EastVariant("none", east_null)

    def reduce(self, fn: Any, init: Any) -> Any:
        """``EastArray.reduce`` — ONE accumulator threads through the segments
        in stream order, so the result (float ordering included) is exactly
        the eager left fold's."""
        from east.types.values._helpers import _fn_init

        fn, init = _fn_init("reduce", fn, init)
        project, (fn,) = self._project(("acc_el", fn, _typed_or_none_t(init)))
        acc = init
        base = 0
        for segment in self._iter_segments(project):
            acc = segment.reduce(_shift_acc_idx(fn, base), acc)
            base += len(segment)
        return acc

    def scan(self, fn: Any, init: Any):
        """``EastArray.scan`` — a scan is order-dependent across segments, so
        ONE accumulator threads through them in stream order (each segment
        scans natively seeded with the previous segment's last accumulator)
        and the per-segment results extend one in-memory array: exactly
        ``load().scan(fn, init)``, float ordering included."""
        import east.types.values as _ev
        from east.types.values._helpers import _fn_init
        from east.types.values.collections import EastArray

        fn, init = _fn_init("scan", fn, init)
        project, (fn,) = self._project(("acc_el", fn, _typed_or_none_t(init)))
        result: Any = EastArray(_ev.type_of(init), [])
        acc = init
        base = 0
        for segment in self._iter_segments(project):
            part = segment.scan(_shift_acc_idx(fn, base), acc)
            if len(part):
                acc = part[len(part) - 1]
                result.extend(part)
            base += len(segment)
        return result

    def map_reduce(self, map_fn: Any, reduce_fn: Any, out: Any = None) -> Any:
        """``EastArray.map_reduce`` — the first segment reduces natively and
        later segments continue the accumulator with a composed fold."""
        from east.types.values.collections import _callback_arity

        project, (map_fn,) = self._project(("el", map_fn))
        acc = None
        seeded = False
        base = 0
        for segment in self._iter_segments(project):
            if not seeded:
                acc = segment.map_reduce(map_fn, reduce_fn, out=out)
                seeded = True
            else:
                mf = _shift_idx(map_fn, base)

                # Keyword-only defaults bind per iteration WITHOUT adding a
                # positional parameter — a positional default would make the
                # eager arity sniffing pass the builtin's index into it.
                def step_idx(b, a, el, i, *, _m=mf):  # noqa: ANN001, ANN202
                    return reduce_fn(b, a, _m(b, el, i))

                def step_plain(b, a, el, *, _m=mf):  # noqa: ANN001, ANN202
                    return reduce_fn(b, a, _m(b, el))

                step = step_idx if _callback_arity(map_fn, 1) >= 2 else step_plain
                acc = segment.reduce(step, acc)
            base += len(segment)
        if not seeded:
            from east.runtime.errors import EastError

            raise EastError("Cannot reduce empty array with no initial value", [])
        return acc

    def sum(self, fn: Any = None) -> Any:
        """``EastArray.sum`` — one accumulator threads the segments, exactly
        the eager fold's element order."""
        from east.types.values.collections import (
            _callback_arity,
            _elem_in,
            _function_out_type,
            _numeric_zero_for,
        )

        project, (fn,) = self._project(("el", fn)) if fn is not None else (None, (None,))
        acc = None
        base = 0
        for segment in self._iter_segments(project):
            if acc is None:
                acc = segment.sum(_shift_idx(fn, base))
            else:
                proj = _shift_idx(fn, base) if fn is not None else None

                def step_bare(_b, a, el):  # noqa: ANN001, ANN202
                    return a + el

                def step_idx(b, a, el, i, *, _p=proj):  # noqa: ANN001, ANN202
                    return a + _p(b, el, i)

                def step_plain(b, a, el, *, _p=proj):  # noqa: ANN001, ANN202
                    return a + _p(b, el)

                if proj is None:
                    step = step_bare
                else:
                    step = step_idx if _callback_arity(fn, 1) >= 2 else step_plain
                acc = segment.reduce(step, acc)
            base += len(segment)
        if acc is not None:
            return acc
        # Empty file: type the zero from the PROJECTION when there is one, as
        # the eager EastArray.sum does — reading element_type instead would
        # raise for a numeric projection over non-numeric elements (#450/#525).
        t = self.element_type if fn is None else _function_out_type(
            fn, _elem_in(fn, self.element_type))
        return _numeric_zero_for(t)

    def mean(self, fn: Any = None) -> float:
        """``EastArray.mean`` — the widened total threads the segments; NaN
        for an empty file, like the eager method."""
        from east.types.values.collections import (
            _callback_arity,
            _elem_in,
            _float_proj,
            _function_out_type,
        )

        project, (fn,) = self._project(("el", fn)) if fn is not None else (None, (None,))
        total = 0.0
        n = 0
        base = 0
        proj = None
        p_wants = False
        for segment in self._iter_segments(project):
            if proj is None:
                t2 = self.element_type if fn is None else _function_out_type(
                    fn, _elem_in(fn, self.element_type))
                proj = _float_proj(fn, t2)
                p_wants = _callback_arity(proj, 1) >= 2
            pf = _shift_idx(proj, base)

            def step_idx(b, a, el, i, *, _p=pf):  # noqa: ANN001, ANN202
                return a + _p(b, el, i)

            def step_plain(b, a, el, *, _p=pf):  # noqa: ANN001, ANN202
                return a + _p(b, el)

            total = segment.reduce(step_idx if p_wants else step_plain, total)
            n += len(segment)
            base += len(segment)
        return total / float(n) if n else float("nan")

    def _extreme(self, by: Any, want_max: bool) -> Any:
        """Per-segment ``{element, key}`` extreme pairs, then one native
        reduction over the candidates under the same first-wins rule, so
        every comparison runs under East's total order in east-c and a tie
        keeps the earliest row. Raises on an empty file, like eager."""
        import east.types.values as _ev
        from east.types.values.collections import EastArray

        self._project(("whole",))  # the result IS an element
        candidates = []
        base = 0
        for segment in self._iter_segments():
            if len(segment):
                candidates.append(segment._extreme_pair(_shift_idx(by, base), want_max))
            base += len(segment)
        if not candidates:
            return EastArray(self.element_type, [])._extreme_pair(by, want_max)
        pairs: Any = EastArray(_ev.type_of(candidates[0]), candidates)
        return pairs._reduce_pairs("key", want_max)["element"]

    def maximum(self, by: Any = None) -> Any:
        """``EastArray.maximum`` — the largest ELEMENT (of ``by(element)``
        when given), segment-streamed; raises on an empty file."""
        return self._extreme(by, True)

    def minimum(self, by: Any = None) -> Any:
        """``EastArray.minimum`` — the smallest ELEMENT, segment-streamed;
        raises on an empty file."""
        return self._extreme(by, False)

    def every(self, pred: Any = None) -> bool:
        """``EastArray.every`` — native short-circuit per segment, stopping
        the scan (and further decoding) at the first counterexample."""
        if pred is None:
            if self.element_type.type != "Boolean":
                raise TypeError("every() without a predicate needs Boolean elements")
            pred = lambda _b, el: el  # noqa: E731
        project, (pred,) = self._project(("el", pred))
        base = 0
        for segment in self._iter_segments(project):
            if not segment.every(_shift_idx(pred, base)):
                return False
            base += len(segment)
        return True

    def some(self, pred: Any = None) -> bool:
        """``EastArray.some`` — native short-circuit per segment."""
        if pred is None:
            if self.element_type.type != "Boolean":
                raise TypeError("some() without a predicate needs Boolean elements")
            pred = lambda _b, el: el  # noqa: E731
        project, (pred,) = self._project(("el", pred))
        base = 0
        for segment in self._iter_segments(project):
            if segment.some(_shift_idx(pred, base)):
                return True
            base += len(segment)
        return False

    def find_first(self, target: Any, key: Any = None):
        """``EastArray.find_first`` — ``some(global index)`` of the first
        match, scanning segment by segment."""
        from east.types.values.primitives import east_null
        from east.types.values.structural import EastVariant

        project, (key,) = self._project(("el", key)) if key is not None \
            else (self._project(("whole",))[0], (None,))
        base = 0
        for segment in self._iter_segments(project):
            hit = segment.find_first(target, key=key)
            if hit.type == "some":
                return EastVariant("some", hit.value + base)
            base += len(segment)
        return EastVariant("none", east_null)

    def find_all(self, value: Any, by: Any = None):
        """``EastArray.find_all`` — global indices, in row order."""
        from east.types.types import IntegerType
        from east.types.values.collections import EastArray

        if by is not None:
            project, (by,) = self._project(("el", by))
        else:
            project, _ = self._project(("whole",))
        result: Any = EastArray(IntegerType, [])
        base = 0
        for segment in self._iter_segments(project):
            local = segment.find_all(value, by=_shift_idx(by, base))
            if base:
                local = local.map(lambda _blk, i, *, _b=base: i + _b, out=IntegerType)
            result.extend(local)
            base += len(segment)
        return result

    def group_find_all(self, key: Any, value: Any, by: Any = None):
        """``EastArray.group_find_all`` — GLOBAL matching indices per group.

        Each segment matches natively and emits indices ALREADY rebased to
        global rows — the probe adds the segment base inside east-c — so the
        per-segment dicts merge by native concat and each group's indices stay
        in row order. Rebasing the grouped arrays afterwards instead would cost
        a python callback per group per segment, i.e. O(rows) python calls on a
        finely segmented file (#470). The group set is the union across
        segments, so a group that matched nowhere still lists an empty array.
        """
        from east.expression import _empty_array_function
        from east.types.types import ArrayType, IntegerType
        from east.types.values.collections import EastDict

        if by is not None:
            project, (key, by) = self._project(("el", key), ("el", by))
        else:
            # With no `by`, matching compares the ELEMENT against `value`.
            project, _ = self._project(("whole",))
        matched = None   # Dict<k2, Array<Integer>> — only the groups that hit
        groups = None    # Set<k2> — every group key the file contains
        k2 = None
        base = 0
        for segment in self._iter_segments(project):
            shifted_key = _shift_idx(key, base)
            pairs, k2, _pair_t = segment._find_index_pairs(
                shifted_key, value, _shift_idx(by, base), base)
            part = pairs.group_to_arrays(lambda _b, p: p["k"], lambda _b, p: p["i"]) \
                if len(pairs) else EastDict(k2, ArrayType(IntegerType))
            seg_groups = segment.to_set(shifted_key)
            base += len(segment)
            if matched is None:
                matched, groups = part, seg_groups
            else:
                _merge_partial(matched, part, lambda _b, x, y: x.concat(y))
                groups.union_in_place(seg_groups)
        if matched is None:
            return EastDict(self.element_type, ArrayType(IntegerType))
        return matched.get_keys(groups, _empty_array_function(k2, IntegerType))

    def group_find_first(self, key: Any, value: Any, by: Any = None):
        """``EastArray.group_find_first`` — ``some(global index)`` of each
        group's first match, ``none`` for a group with none."""
        from east.types.types import IntegerType, OptionType

        # No empty guard: `group_find_all` already answers an empty file with
        # an empty dict, and `map` carries the key type and `out=` through it
        # — guarding would only decode segment 0 a second time.
        return self.group_find_all(key, value, by).map(
            lambda _b, idxs: idxs.try_get(0), out=OptionType(IntegerType))

    def _group_find_extreme(self, key: Any, by: Any, want_max: bool):
        """Index of each group's extreme element, GLOBAL across segments.

        Each segment reduces to its own ``{by, index}`` pairs; merging them
        applies the SAME first-wins tie rule left-associatively in stream
        order, so a tie across segments keeps the earlier row — exactly the
        eager (and TS) answer."""
        from east.types.types import IntegerType
        from east.types.values.collections import EastArray, EastDict

        if by is not None:
            project, (key, by) = self._project(("el", key), ("el", by))
        else:
            # With no `by`, the extreme compares whole elements.
            project, _ = self._project(("whole",))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment._group_find_extreme_pairs(
                _shift_idx(key, base), _shift_idx(by, base), want_max)
            pair_t = part.value_type
            if base:
                part = part.map(
                    lambda _blk, p, *, _b=base: {"by": p["by"], "index": p["index"] + _b},
                    out=pair_t)
            base += len(segment)
            if result is None:
                result = part
            else:
                combine = EastArray._group_extreme_combine(
                    pair_t, result.key_type, want_max)
                _merge_partial(result, part, combine.fn)
        return result.map(lambda _b, p: p["index"], out=IntegerType) \
            if result is not None else EastDict(self.element_type, IntegerType)

    def group_find_minimum(self, key: Any, by: Any = None):
        """``EastArray.group_find_minimum`` — global index of each group's
        smallest element/projection (ties keep the earliest row)."""
        return self._group_find_extreme(key, by, want_max=False)

    def group_find_maximum(self, key: Any, by: Any = None):
        """``EastArray.group_find_maximum`` — global index of each group's
        largest element/projection (ties keep the earliest row)."""
        return self._group_find_extreme(key, by, want_max=True)

    def _find_extreme(self, by: Any, want_max: bool):
        """``some(global index)`` of the first extreme: per-segment ``{by,
        index}`` pairs (indices rebased inside east-c), reduced natively
        under the same first-wins rule; ``none`` on an empty file."""
        import east.types.values as _ev
        from east.types.construct import none as _none
        from east.types.construct import some as _some
        from east.types.values.collections import EastArray

        if by is not None:
            project, (by,) = self._project(("el", by))
        else:
            project, _ = self._project(("whole",))
        candidates = []
        base = 0
        for segment in self._iter_segments(project):
            if len(segment):
                candidates.append(segment._extreme_index_pair(_shift_idx(by, base), want_max, base))
            base += len(segment)
        if not candidates:
            return _none
        pairs: Any = EastArray(_ev.type_of(candidates[0]), candidates)
        return _some(pairs._reduce_pairs("by", want_max)["index"])

    def find_maximum(self, by: Any = None):
        """``EastArray.find_maximum`` — ``some(global index)`` of the first
        maximum, segment-streamed; ``none`` on an empty file."""
        return self._find_extreme(by, True)

    def find_minimum(self, by: Any = None):
        """``EastArray.find_minimum`` — ``some(global index)`` of the first
        minimum, segment-streamed; ``none`` on an empty file."""
        return self._find_extreme(by, False)

    def is_sorted(self, key: Any = None) -> bool:
        """``EastArray.is_sorted`` — native per segment, with each boundary
        pair compared under East's total order via the East comparison
        namespace (which delegates to east-c)."""
        import east.types.values as _ev
        from east.namespace import East

        if key is not None:
            project, (key,) = self._project(("el", key))
        else:
            project, _ = self._project(("whole",))
        from east.expression.statements import EagerBlock

        prev_key = None
        t2 = None
        for segment in self._iter_segments(project):
            if not segment.is_sorted(key):
                return False
            first = segment[0]
            k_first = first if key is None else key(EagerBlock(), first)
            if prev_key is not None:
                if t2 is None:
                    t2 = _ev.type_of(k_first)
                if not East.less_equal(t2, prev_key, k_first):
                    return False
            last = segment[len(segment) - 1]
            prev_key = last if key is None else key(EagerBlock(), last)
        return True

    def for_each(self, fn: Any) -> None:
        """``EastArray.for_each`` — streams the segments; ``fn`` sees global
        indices when it takes ``(el, idx)``."""
        project, (fn,) = self._project(("el", fn))
        base = 0
        for segment in self._iter_segments(project):
            segment.for_each(_shift_idx(fn, base))
            base += len(segment)

    def to_set(self, key: Any = None):
        """``EastArray.to_set`` — per-segment sets unioned natively."""
        from east.types.values.collections import EastSet

        if key is not None:
            project, (key,) = self._project(("el", key))
        else:
            project, _ = self._project(("whole",))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.to_set(_shift_idx(key, base))
            base += len(segment)
            if result is None:
                result = part
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(self.element_type)

    def unique(self):
        """``EastArray.unique`` — the distinct elements as a set."""
        return self.to_set()

    def to_dict(self, key: Any, value: Any = None, combine: Any = None):
        """``EastArray.to_dict`` over the whole file. A key colliding across
        segments resolves through ``combine`` left-associatively in stream
        order (use an associative ``combine``, as with ``map_reduce``);
        without ``combine`` any duplicate errors, exactly like eager."""
        from east.types.values.collections import EastDict

        if value is not None:
            project, (key, value) = self._project(("el", key), ("el", value))
        else:
            # With no value projection the dict's values ARE the elements.
            project, _ = self._project(("whole",))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.to_dict(
                _shift_idx(key, base),
                value=_shift_idx(value, base) if value is not None else None,
                combine=combine,
            )
            base += len(segment)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, combine)
        return result if result is not None else EastDict(
            self.element_type, self.element_type)

    def group_by(self, key: Any):
        """``EastArray.group_by`` — per-segment groups merged by native
        concat, so each group's array keeps exact row order."""
        from east.types.types import ArrayType
        from east.types.values.collections import EastDict

        self._project(("whole",))  # group arrays embed whole elements
        result = None
        base = 0
        for segment in self._iter_segments():
            part = segment.group_by(_shift_idx(key, base))
            base += len(segment)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.concat(y))
        return result if result is not None else EastDict(
            self.element_type, ArrayType(self.element_type))

    def group_reduce(self, key: Any, init: Any, fold: Any):
        """``EastArray.group_reduce`` — each segment's group fold SEEDS its
        init from the running per-group accumulators, so every element folds
        exactly once, in stream order: the result (float ordering included)
        is the eager one. The key and accumulator types come from the
        callbacks' captured output types, exactly as the eager method derives
        them (#625)."""
        from east.types.values.collections import EastDict, _elem_in, _function_out_type

        gk_t = _function_out_type(key, _elem_in(key, self.element_type))
        acc_t = _function_out_type(init, [gk_t])
        project, (key, fold) = self._project(("el", key), ("acc_el", fold, acc_t))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            seeded = init if result is None else (
                lambda b, gk, _acc=result, _init=init: _acc.get_or_default(gk, _init(b, gk)))
            part = segment.group_reduce(
                _shift_idx(key, base), seeded, _shift_acc_idx(fold, base))
            base += len(segment)
            if result is None:
                result = part
            else:
                keys = part.to_array(lambda _b, _v, k: k, out=result.key_type)
                values = part.to_array(lambda _b, v: v, out=result.value_type)
                result.update_many(keys, values)
        return result if result is not None else EastDict(
            self.element_type, self.element_type)

    def group_size(self, key: Any = None):
        """``EastArray.group_size`` — count per group."""
        return self.to_dict(
            key if key is not None else (lambda _b, el: el),
            value=lambda _b, _el: 1,
            combine=lambda _b, x, y: x + y,
        )

    def group_sum(self, key: Any, fn: Any = None):
        """``EastArray.group_sum`` — element-order-exact via the seeded
        :meth:`group_reduce`."""
        from east.types.values.collections import (
            _callback_arity,
            _elem_in,
            _function_out_type,
            _numeric_zero_for,
        )

        # The zero is typed from the PROJECTION, rows or none — matching the
        # eager EastArray.group_sum, so a file and its loaded value cannot
        # answer with differently-typed dicts (#450/#525).
        t2 = self.element_type if fn is None else _function_out_type(
            fn, _elem_in(fn, self.element_type))
        zero = _numeric_zero_for(t2)
        proj: Any = fn if fn is not None else (lambda _b, el: el)
        wants_idx = fn is not None and _callback_arity(fn, 1) >= 2
        step = (lambda b, acc, el, i: acc + proj(b, el, i)) if wants_idx \
            else (lambda b, acc, el: acc + proj(b, el))
        return self.group_reduce(key, lambda _b, _k: zero, step)

    def group_mean(self, key: Any, fn: Any = None):
        """``EastArray.group_mean`` — the eager sum/count/divide composition
        over the seeded :meth:`group_reduce`."""
        from east.namespace import East
        from east.types.types import FloatType
        from east.types.values.collections import (
            _callback_arity,
            _elem_in,
            _float_proj,
            _function_out_type,
        )

        t2 = self.element_type if fn is None else _function_out_type(
            fn, _elem_in(fn, self.element_type))
        proj = _float_proj(fn, t2)
        p_wants = _callback_arity(proj, 1) >= 2
        step = (lambda b, acc, el, i: acc + proj(b, el, i)) if p_wants \
            else (lambda b, acc, el: acc + proj(b, el))
        sums = self.group_reduce(key, lambda _b, _k: 0.0, step)
        counts = self.group_size(key).map(lambda _b, c: East.Integer.to_float(c), out=FloatType)
        # Nothing to divide on the empty path — and its degenerate inferred
        # types would make the (never-run) combine fail to capture, which the
        # capture's loud contract surfaces (#543).
        if len(sums) or len(counts):
            sums.merge_all(counts, lambda _b, s, c, _k: s / c, lambda _b, _k: 0.0)
        return sums

    def _group_extreme(self, key: Any, by: Any, want_max: bool):
        """Each group's extreme ELEMENT: per-segment ``{by, elem}`` pairs
        merged under the same first-wins collision rule (max/min are
        associative, so the merge is exact; a boundary tie keeps the
        earlier-stream element, like the eager left fold), then the element."""
        from east.types.values.collections import EastArray, EastDict, _elem_in, _function_out_type

        self._project(("whole",))  # group values ARE elements
        result = None
        base = 0
        for segment in self._iter_segments():
            part = segment._group_extreme_pairs(_shift_idx(key, base), _shift_idx(by, base), want_max)
            base += len(segment)
            if result is None:
                result = part
            else:
                combine = EastArray._group_extreme_combine(part.value_type, result.key_type, want_max)
                _merge_partial(result, part, combine.fn)
        if result is None:
            k2 = _function_out_type(key, _elem_in(key, self.element_type))
            return EastDict(k2, self.element_type)
        return result.map(lambda _b, pair: pair["elem"], out=self.element_type)

    def group_maximum(self, key: Any, by: Any = None):
        """``EastArray.group_maximum`` — the largest ELEMENT per group,
        segment-streamed."""
        return self._group_extreme(key, by, True)

    def group_minimum(self, key: Any, by: Any = None):
        """``EastArray.group_minimum`` — the smallest ELEMENT per group,
        segment-streamed."""
        return self._group_extreme(key, by, False)

    def group_every(self, key: Any, pred: Any):
        """``EastArray.group_every`` — per group: all members satisfy."""
        from east.types.values.collections import _callback_arity

        step = (lambda b, acc, el, i: acc & pred(b, el, i)) if _callback_arity(pred, 1) >= 2 \
            else (lambda b, acc, el: acc & pred(b, el))
        return self.group_reduce(key, lambda _b, _k: True, step)

    def group_some(self, key: Any, pred: Any):
        """``EastArray.group_some`` — per group: any member satisfies."""
        from east.types.values.collections import _callback_arity

        step = (lambda b, acc, el, i: acc | pred(b, el, i)) if _callback_arity(pred, 1) >= 2 \
            else (lambda b, acc, el: acc | pred(b, el))
        return self.group_reduce(key, lambda _b, _k: False, step)

    def group_to_arrays(self, key: Any, value: Any = None):
        """``EastArray.group_to_arrays`` — per-segment groups merged by
        native concat (exact row order per group)."""
        from east.types.types import ArrayType
        from east.types.values.collections import EastDict

        if value is None:
            return self.group_by(key)
        project, (key, value) = self._project(("el", key), ("el", value))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.group_to_arrays(_shift_idx(key, base), _shift_idx(value, base))
            base += len(segment)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.concat(y))
        return result if result is not None else EastDict(
            self.element_type, ArrayType(self.element_type))

    def group_to_sets(self, key: Any, value: Any = None):
        """``EastArray.group_to_sets`` — per-segment groups merged by native
        union."""
        from east.types.types import SetType
        from east.types.values.collections import EastDict

        if value is not None:
            project, (key, value) = self._project(("el", key), ("el", value))
        else:
            project, _ = self._project(("whole",))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.group_to_sets(_shift_idx(key, base), _shift_idx(value, base))
            base += len(segment)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.union(y))
        return result if result is not None else EastDict(
            self.element_type, SetType(self.element_type))

    def group_to_dicts(self, key: Any, key2: Any, value: Any = None, combine: Any = None):
        """``EastArray.group_to_dicts`` — inner dicts merged per group; an
        inner key shared across segments resolves through ``combine`` (or
        raises the duplicate-key error, like eager)."""
        from east.types.types import DictType
        from east.types.values.collections import EastDict

        if value is not None:
            project, (key, key2, value) = self._project(
                ("el", key), ("el", key2), ("el", value))
        else:
            project, _ = self._project(("whole",))
        result = None
        inner = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.group_to_dicts(
                _shift_idx(key, base), _shift_idx(key2, base),
                _shift_idx(value, base) if value is not None else None, combine)
            base += len(segment)
            if result is None:
                result = part
            else:
                if inner is None:
                    inner = _inner_dict_merge(result.value_type, combine)
                _merge_partial(result, part, inner)
        return result if result is not None else EastDict(
            self.element_type, DictType(self.element_type, self.element_type))

    def flat_map(self, fn: Any, out: Any = None):
        """``EastArray.flat_map`` — per-element arrays concatenated in row
        order."""
        from east.types.types import NullType
        from east.types.values.collections import EastArray

        project, (fn,) = self._project(("el", fn))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.flat_map(_shift_idx(fn, base), out=out)
            base += len(segment)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            out if out is not None else NullType, [])

    def flatten_to_set(self, fn: Any, out: Any = None):
        """``EastArray.flatten_to_set`` — per-element sets unioned
        natively."""
        from east.types.values.collections import EastSet

        project, (fn,) = self._project(("el", fn))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.flatten_to_set(_shift_idx(fn, base), out=out)
            base += len(segment)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(
            out if out is not None else self.element_type)

    def flatten_to_dict(self, fn: Any, combine: Any = None):
        """``EastArray.flatten_to_dict`` — per-element dicts merged; keys
        shared across segments resolve through ``combine`` (or raise the
        duplicate-key error, like eager)."""
        from east.types.values.collections import EastDict

        project, (fn,) = self._project(("el", fn))
        result = None
        base = 0
        for segment in self._iter_segments(project):
            part = segment.flatten_to_dict(_shift_idx(fn, base), combine)
            base += len(segment)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, combine)
        return result if result is not None else EastDict(
            self.element_type, self.element_type)

    def string_join(self, separator: str) -> str:
        """``EastArray.string_join`` — per-segment native joins, joined
        natively."""
        from east.types.types import StringType
        from east.types.values.collections import EastArray

        parts: Any = EastArray(StringType, [])
        for segment in self._iter_segments():
            parts.push_last(segment.string_join(separator))
        return parts.string_join(separator)

    def to_columns(self, fields: Any = None) -> dict[str, Any]:
        """``EastArray.to_columns`` — one columnar crossing per segment,
        concatenated per column at the end."""
        import numpy as np

        from east.types.values.collections import EastArray

        # An explicit field list IS a projection declaration.
        project = self._project(("fields", list(fields)))[0] if fields is not None else None
        collected: dict[str, list] = {}
        for segment in self._iter_segments(project):
            for name, col in segment.to_columns(fields).items():
                collected.setdefault(name, []).append(col)
        if not collected:
            return EastArray(self.element_type, []).to_columns(fields)
        return {
            name: np.concatenate(parts) if isinstance(parts[0], np.ndarray)
            else [x for part in parts for x in part]
            for name, parts in collected.items()
        }

    def map_batches(self, fn: Any, out: Any = None, batch_size: int = 100_000):
        """``EastArray.map_batches`` — columnar batches per segment (batch
        boundaries follow the segments, so ``fn`` must be row-wise, the same
        contract as the eager 'batches may shrink' rule)."""
        from east.types.values.collections import EastArray

        out_type = out if out is not None else self.element_type
        result = None
        for segment in self._iter_segments():
            part = segment.map_batches(fn, out=out_type, batch_size=batch_size)
            if result is None:
                result = part
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            self.element_type, []).map_batches(fn, out=out_type, batch_size=batch_size)


class Beast2DictFile(Beast2File, EastDict):
    """A beast2 v5 Dict file: a first-class, read-only ``EastDict`` value
    mirroring the eager read surface (#560). Mutators raise.

    Keyed point reads decode only the owning segment: east-c binary-searches
    the segment *fences* (each segment's first key, decoded from a bounded
    probe of its frame and cached) to pick the segment, decodes it through
    the pager's shared cache, and answers from the in-segment b-tree
    with a frozen value. The wire contract guarantees disjoint ascending
    segments; a corrupt (or pre-contract) blob that violates it raises
    ``segments are not disjoint ascending key ranges`` instead of reporting
    false misses.
    """

    @property
    def key_type(self):
        """The dict's key type."""
        return self.collection_type.value["key"]

    @property
    def value_type(self):
        """The dict's value type."""
        return self.collection_type.value["value"]

    def size(self) -> int:
        """Entry count from the index (see ``__len__`` for exactness)."""
        return len(self)

    def keys(self):
        """The set of keys (``EastDict.keys``), built by streaming segments
        and unioning natively — the values decode to NOTHING (an empty
        projection) when the blob supports it, so the scan costs keys, not
        rows (#599)."""
        from east.types.values.collections import EastSet

        project, _ = self._project(("fields", []))
        out: Any = EastSet(self.key_type)
        for segment in self._iter_segments(project):
            out.union_in_place(segment.keys())
        return out

    def items(self):
        """Yield ``(key, value)`` pairs in stream order, one segment resident
        at a time. A python-boundary convenience: every pair crosses into
        python — fine for small results, never the scan idiom for large files
        (stream :meth:`segments` and process each batch natively instead)."""
        for segment in self._iter_segments():
            yield from segment.items()

    def values(self):
        """Yield values (same boundary caveat as :meth:`items`)."""
        for _k, v in self.items():
            yield v

    def __iter__(self):
        """Yield keys in stream order (same boundary caveat as :meth:`items`)."""
        for k, _v in self.items():
            yield k

    def get(self, key: Any, default: Any = None) -> Any:
        """Value for ``key`` (``EastDict.get``): a missing key raises, like
        ``file[key]``; ``default`` is a value, or a ``default(b, key)`` body
        producing one. One fence search, at most one segment decode."""
        found, value = self._require_pages()._core.get_key(key)
        if found:
            return value
        if default is None:
            return self[key]
        if callable(default) and self.value_type.type not in ("Function", "AsyncFunction"):
            from east.expression.statements import EagerBlock

            return default(EagerBlock(), key)
        return default

    def get_or_default(self, key: Any, default: Any) -> Any:
        """Value for ``key``, or ``default`` if absent
        (``EastDict.get_or_default``)."""
        found, value = self._require_pages()._core.get_key(key)
        return value if found else default

    def try_get(self, key: Any):
        """``some(value)`` if ``key`` is present, else ``none``
        (``EastDict.try_get``)."""
        from east.types.values.primitives import east_null
        from east.types.values.structural import EastVariant

        found, value = self._require_pages()._core.get_key(key)
        return EastVariant("some", value) if found else EastVariant("none", east_null)

    def has(self, key: Any) -> bool:
        """Whether ``key`` is present (``EastDict.has``)."""
        found, _ = self._require_pages()._core.get_key(key)
        return found

    def get_keys(self, keys, fill):
        """Restrict to ``keys``, filling the absent ones — the
        ``EastDict.get_keys`` contract: a dict keyed exactly by ``keys``,
        existing values where present, ``fill(b, key)`` otherwise.

        east-c merges the sorted keys against the fences in one forward
        pass, so each owning segment decodes exactly once no matter how many
        keys land in it. The present entries then go through the eager
        ``EastDict.get_keys`` for the fill, so ``fill`` is captured and run
        exactly as it is on an in-memory dict — only per missing key.
        """
        from east.types.values.collections import EastSet

        if not isinstance(keys, EastSet):
            keys = EastSet(self.key_type, keys)
        found, missing = self._require_pages()._core.get_keys(keys)
        if not len(missing):
            return found
        return EastDict.get_keys(found, keys, fill)

    def __getitem__(self, key):
        """Mapping read: the stored value, or ``KeyError`` — the same message
        the eager dict proxy raises."""
        found, value = self._require_pages()._core.get_key(key)
        if not found:
            from east.serialization.east_printer import print_east

            raise KeyError(f"Dict does not contain key {print_east(key, self.key_type)}")
        return value

    def __contains__(self, key):
        found, _ = self._require_pages()._core.get_key(key)
        return found

    def range(self, from_: Any = None, to: Any = None):
        """The entries from the first key at or past ``from_`` up to, and not
        including, the first at or past ``to`` (``EastDict.range``), read
        from the file at the cost of the range.

        Args:
            from_: Where the range starts: the whole key or, for a struct key,
                its first fields as a dict in any order. Left out, the file's
                first key.
            to: Where the range stops, written as ``from_`` is; the first key
                at or past it is not in the range. Left out, the range runs to
                the file's last key.

        Returns:
            A read-only dict over the same open file. Each end is found by
            the fences and the one segment that can hold it; a file opened
            without ``project=`` gives a dict that reads on from the pager —
            its size reads no segment between its ends, a keyed read tests the
            bounds first, iterating it reads its segments each once — and
            holds the file open until it is dropped. Under ``project=`` the
            range's rows are read as it is made, the segments they span each
            once. Either way it refuses a change at any depth; ``copy()`` gives
            a dict to change.

        Raises:
            EastTypeError: When a bound is no leading part of the key, naming
                the key's fields in order.
            ExpressionError: When a bound is written in a function's body:
                pass the file to the function, and take the range of its
                parameter.
        """
        from east.types.values.collections import _bound_traced

        if _bound_traced(from_) or _bound_traced(to):
            raise _traced_bound_refusal("range")
        return self._key_range(
            _file_range_end("from", self.key_type, from_),
            _file_range_end("to", self.key_type, to))

    def prefix(self, fields: Any):
        """The entries whose key begins with ``fields`` — the first fields of
        a struct key, as a dict (``EastDict.prefix``) — read from the file at
        the cost of the range, as :meth:`range` reads one.

        Args:
            fields: The key's first fields, in any order: ``{"press": "P1"}``.

        Returns:
            A read-only dict over the same open file, as :meth:`range` gives.

        Raises:
            EastTypeError: When ``fields`` is no leading part of the key, or
                the key is not a struct — read one key with ``get``, or the
                keys between two with ``range`` — or is ``None``.
            ExpressionError: When ``fields`` is written in a function's body:
                pass the file to the function, and take the prefix of its
                parameter.
        """
        from east.types.values.collections import _bound_traced

        if _bound_traced(fields):
            raise _traced_bound_refusal("prefix")
        return self._key_range(*_file_prefix_ends(self.key_type, fields))

    def min_key(self):
        """The least key as an Option (``EastDict.min_key``), read from the
        index: no segment is decoded."""
        return self._end_key(False)

    def max_key(self):
        """The greatest key as an Option (``EastDict.max_key``): the last
        segment is decoded and no other."""
        return self._end_key(True)

    # ----- Segment-streamed compute (issue #481 W4) ------------------------
    # Dict folds stream disjointness-verified segments (the keyed-read
    # contract), so cross-segment merges can never double-count a key.

    def for_each(self, fn: Any) -> None:
        """``EastDict.for_each`` — streams entries in key order."""
        project, (fn,) = self._project(("kv", fn))
        for segment in self._disjoint_segments(project):
            segment.for_each(fn)

    def map(self, fn: Any, out: Any = None):
        """``EastDict.map`` over the whole file — per-segment native maps,
        bulk-merged (segments are key-disjoint, so nothing collides)."""
        from east.types.values.collections import EastDict

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.map(fn, out=out)
            if result is None:
                result = part
                out = part.value_type
            else:
                _append_disjoint(result, part)
        return result if result is not None else EastDict(
            self.key_type, out if out is not None else self.value_type)

    def filter(self, predicate: Any):
        """``EastDict.filter`` over the whole file."""
        from east.types.values.collections import EastDict

        self._project(("whole",))  # the result embeds whole values
        result = None
        for segment in self._disjoint_segments():
            part = segment.filter(predicate)
            if result is None:
                result = part
            else:
                _append_disjoint(result, part)
        return result if result is not None else EastDict(self.key_type, self.value_type)

    def filter_map(self, fn: Any, out: Any = None):
        """``EastDict.filter_map`` over the whole file."""
        from east.types.values.collections import EastDict

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.filter_map(fn, out=out)
            if result is None:
                result = part
                out = part.value_type
            else:
                _append_disjoint(result, part)
        return result if result is not None else EastDict(
            self.key_type, out if out is not None else self.value_type)

    def first_map(self, fn: Any, out: Any = None):
        """``EastDict.first_map`` — key order, stopping at the first
        ``some`` (later segments never decode)."""
        from east.types.values.primitives import east_null
        from east.types.values.structural import EastVariant

        project, (fn,) = self._project(("kv", fn))
        for segment in self._disjoint_segments(project):
            hit = segment.first_map(fn, out=out)
            if hit.type == "some":
                return hit
        return EastVariant("none", east_null)

    def map_reduce(self, map_fn: Any, reduce_fn: Any, out: Any = None) -> Any:
        """``EastDict.map_reduce`` — first segment reduces natively, later
        segments continue the accumulator with a composed fold."""
        from east.types.values.collections import _as_kv_fn

        project, (map_fn,) = self._project(("kv", map_fn))
        mf = _as_kv_fn(map_fn)
        acc = None
        seeded = False
        for segment in self._disjoint_segments(project):
            if not seeded:
                acc = segment.map_reduce(map_fn, reduce_fn, out=out)
                seeded = True
            else:
                acc = segment.reduce(lambda b, a, v, k: reduce_fn(b, a, mf(b, v, k)), acc)
        if not seeded:
            raise ValueError("map_reduce on an empty Dict")
        return acc

    def reduce(self, fn: Any, init: Any) -> Any:
        """``EastDict.reduce`` — one accumulator threads the segments in key
        order, exactly the eager fold."""
        from east.types.values._helpers import _fn_init

        fn, init = _fn_init("reduce", fn, init)
        project, (fn,) = self._project(("acc_kv", fn, _typed_or_none_t(init)))
        acc = init
        for segment in self._disjoint_segments(project):
            acc = segment.reduce(fn, acc)
        return acc

    def scan(self, fn: Any, init: Any):
        """``EastDict.scan`` — order-dependent across segments, so one
        accumulator threads them in key order (each segment scans natively
        seeded with the previous segment's last accumulator) and the
        per-segment results extend one in-memory array: exactly
        ``load().scan(fn, init)``."""
        import east.types.values as _ev
        from east.types.values._helpers import _fn_init
        from east.types.values.collections import EastArray

        fn, init = _fn_init("scan", fn, init)
        project, (fn,) = self._project(("acc_kv", fn, _typed_or_none_t(init)))
        result: Any = EastArray(_ev.type_of(init), [])
        acc = init
        for segment in self._disjoint_segments(project):
            part = segment.scan(fn, acc)
            if len(part):
                acc = part[len(part) - 1]
                result.extend(part)
        return result

    def every(self, pred: Any = None) -> bool:
        """``EastDict.every`` — native short-circuit per segment, stopping
        the scan (and further decoding) at the first counterexample."""
        if pred is None:
            if self.value_type.type != "Boolean":
                raise TypeError("every() without a predicate needs Boolean values")
            pred = lambda _b, v: v  # noqa: E731
        project, (pred,) = self._project(("kv", pred))
        return all(segment.every(pred) for segment in self._disjoint_segments(project))

    def some(self, pred: Any = None) -> bool:
        """``EastDict.some`` — native short-circuit per segment."""
        if pred is None:
            if self.value_type.type != "Boolean":
                raise TypeError("some() without a predicate needs Boolean values")
            pred = lambda _b, v: v  # noqa: E731
        project, (pred,) = self._project(("kv", pred))
        return any(segment.some(pred) for segment in self._disjoint_segments(project))

    def sum(self, fn: Any = None) -> Any:
        """``EastDict.sum`` — one accumulator threads the segments in key
        order, exactly the eager fold's element order."""
        from east.types.values.collections import _function_out_type, _numeric_zero_for

        project, (fn,) = self._project(("kv", fn)) if fn is not None else (None, (None,))
        acc = None
        for segment in self._disjoint_segments(project):
            if acc is None:
                acc = segment.sum(fn)
            else:
                from east.types.values.collections import _as_kv_fn

                proj = _as_kv_fn(fn) if fn is not None else (lambda _b, v, _k: v)

                def step(b, a, v, k, *, _p=proj):  # noqa: ANN001, ANN202
                    return a + _p(b, v, k)
                acc = segment.reduce(step, acc)
        if acc is not None:
            return acc
        # Empty file: the zero is typed from the PROJECTION when there is one,
        # as the eager EastDict.sum types it — reading value_type instead would
        # raise for a numeric projection over non-numeric values, and return an
        # Integer zero where a Float projection returns 0.0 (#450).
        from east.types.values.collections import _kv_in

        t = self.value_type if fn is None else _function_out_type(
            fn, _kv_in(fn, self.value_type, self.key_type))
        return _numeric_zero_for(t)

    def mean(self, fn: Any = None) -> float:
        """``EastDict.mean`` — widened total threads the segments; NaN when
        empty, like eager."""
        from east.types.values.collections import _as_kv_fn, _float_proj, _function_out_type, _kv_in

        project, (fn,) = self._project(("kv", fn)) if fn is not None else (None, (None,))
        total = 0.0
        n = 0
        proj = None
        for segment in self._disjoint_segments(project):
            if proj is None:
                t2 = self.value_type if fn is None else _function_out_type(
                    fn, _kv_in(fn, self.value_type, self.key_type))
                proj = _as_kv_fn(_float_proj(fn, t2))
            def step(b, a, v, k, *, _p=proj):  # noqa: ANN001, ANN202
                return a + _p(b, v, k)
            total = segment.reduce(step, total)
            n += len(segment)
        return total / float(n) if n else float("nan")

    def to_array(self, fn: Any, out: Any = None):
        """``EastDict.to_array`` — one element per entry, in key order."""
        from east.types.types import NullType
        from east.types.values.collections import EastArray

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.to_array(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            out if out is not None else NullType, [])

    def to_set(self, fn: Any, out: Any = None):
        """``EastDict.to_set`` — per-segment sets unioned natively."""
        from east.types.values.collections import EastSet

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.to_set(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(
            out if out is not None else self.key_type)

    def to_dict(self, key_fn: Any, value_fn: Any = None, combine: Any = None,
                key_out: Any = None, value_out: Any = None):
        """``EastDict.to_dict`` — re-keyed per segment; a new key colliding
        across segments resolves through ``combine`` left-associatively in
        stream order (use an associative ``combine``)."""
        from east.types.values.collections import EastDict

        if value_fn is None:
            value_fn = lambda _b, v: v  # noqa: E731
        project, (key_fn, value_fn) = self._project(("kv", key_fn), ("kv", value_fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.to_dict(key_fn, value_fn, combine,
                                   key_out=key_out, value_out=value_out)
            if result is None:
                result = part
                key_out = part.key_type
                value_out = part.value_type
            else:
                _merge_partial(result, part, combine)
        return result if result is not None else EastDict(
            key_out if key_out is not None else self.key_type,
            value_out if value_out is not None else self.value_type)

    def flatten_to_array(self, fn: Any, out: Any = None):
        """``EastDict.flatten_to_array`` — per-entry arrays concatenated in
        key order."""
        from east.types.types import NullType
        from east.types.values.collections import EastArray

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.flatten_to_array(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            out if out is not None else NullType, [])

    def flatten_to_set(self, fn: Any, out: Any = None):
        """``EastDict.flatten_to_set`` — per-entry sets unioned natively."""
        from east.types.values.collections import EastSet

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.flatten_to_set(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(
            out if out is not None else self.key_type)

    def flatten_to_dict(self, fn: Any, combine: Any = None):
        """``EastDict.flatten_to_dict`` — per-entry dicts merged; shared
        keys resolve through ``combine`` (or raise, like eager)."""
        from east.types.values.collections import EastDict

        project, (fn,) = self._project(("kv", fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.flatten_to_dict(fn, combine)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, combine)
        return result if result is not None else EastDict(self.key_type, self.value_type)

    def group_reduce(self, key_fn: Any, init_fn: Any, fold_fn: Any,
                     key_out: Any = None, acc_out: Any = None):
        """``EastDict.group_reduce`` — each segment's fold SEEDS its init from
        the running per-group accumulators, so every entry folds exactly
        once, in key order: the eager result, float ordering included."""
        from east.types.values.collections import EastDict, _function_out_type, _kv_in

        gk_t = _function_out_type(key_fn, _kv_in(key_fn, self.value_type, self.key_type))
        acc_t = _function_out_type(init_fn, [gk_t])
        project, (key_fn, fold_fn) = self._project(
            ("kv", key_fn), ("acc_kv", fold_fn, acc_t))
        result = None
        for segment in self._disjoint_segments(project):
            seeded = init_fn if result is None else (
                lambda b, gk, _acc=result, _init=init_fn: _acc.get_or_default(gk, _init(b, gk)))
            part = segment.group_reduce(key_fn, seeded, fold_fn,
                                        key_out=key_out, acc_out=acc_out)
            if result is None:
                result = part
                key_out = part.key_type
                acc_out = part.value_type
            else:
                keys = part.to_array(lambda _b, _v, k: k, out=result.key_type)
                values = part.to_array(lambda _b, v: v, out=result.value_type)
                result.update_many(keys, values)
        return result if result is not None else EastDict(
            key_out if key_out is not None else self.key_type,
            acc_out if acc_out is not None else self.value_type)

    def group_fold(self, key_fn: Any, init_fn: Any, fold_fn: Any,
                   key_out: Any = None, acc_out: Any = None):
        """Deprecated alias for :meth:`group_reduce` (issue #535), mirroring
        the ``EastDict`` alias."""
        import warnings

        warnings.warn(
            "Beast2DictFile.group_fold is deprecated: the grouped fold is "
            "spelled group_reduce on every container (TS groupReduce). See "
            "issue #535.",
            DeprecationWarning,
            stacklevel=2,
        )
        return self.group_reduce(key_fn, init_fn, fold_fn,
                                 key_out=key_out, acc_out=acc_out)

    def group_size(self, key_fn: Any):
        """``EastDict.group_size`` — count per group."""
        return self.to_dict(key_fn, lambda _b, _v: 1, lambda _b, x, y, _key: x + y)

    def group_sum(self, key_fn: Any, fn: Any = None):
        """``EastDict.group_sum`` — element-order-exact via the seeded
        :meth:`group_reduce`."""
        from east.types.values.collections import (
            _as_kv_fn,
            _function_out_type,
            _kv_in,
            _numeric_zero_for,
        )

        t2 = self.value_type if fn is None else _function_out_type(
            fn, _kv_in(fn, self.value_type, self.key_type))
        zero = _numeric_zero_for(t2)
        proj = _as_kv_fn(fn) if fn is not None else (lambda _b, v, _k: v)
        return self.group_reduce(key_fn, lambda _b, _k: zero,
                                 lambda b, acc, v, k: acc + proj(b, v, k))

    def group_mean(self, key_fn: Any, fn: Any = None):
        """``EastDict.group_mean`` — the eager sum/count/divide composition
        over the seeded :meth:`group_reduce`."""
        from east.namespace import East
        from east.types.types import FloatType
        from east.types.values.collections import _as_kv_fn, _float_proj, _function_out_type, _kv_in

        t2 = self.value_type if fn is None else _function_out_type(
            fn, _kv_in(fn, self.value_type, self.key_type))
        proj = _as_kv_fn(_float_proj(fn, t2))
        sums = self.group_reduce(key_fn, lambda _b, _k: 0.0,
                                 lambda b, acc, v, k: acc + proj(b, v, k))
        counts = self.group_size(key_fn).map(lambda _b, c: East.Integer.to_float(c), out=FloatType)
        # Nothing to divide on the empty path — and its degenerate inferred
        # types would make the (never-run) combine fail to capture, which the
        # capture's loud contract surfaces (#543).
        if len(sums) or len(counts):
            sums.merge_all(counts, lambda _b, s, c, _k: s / c, lambda _b, _k: 0.0)
        return sums

    def group_every(self, key_fn: Any, pred: Any):
        """``EastDict.group_every`` — per group: all entries satisfy."""
        from east.types.values.collections import _as_kv_fn

        p = _as_kv_fn(pred)
        return self.group_reduce(key_fn, lambda _b, _k: True,
                                 lambda b, acc, v, k: acc & p(b, v, k))

    def group_some(self, key_fn: Any, pred: Any):
        """``EastDict.group_some`` — per group: any entry satisfies."""
        from east.types.values.collections import _as_kv_fn

        p = _as_kv_fn(pred)
        return self.group_reduce(key_fn, lambda _b, _k: False,
                                 lambda b, acc, v, k: acc | p(b, v, k))

    def group_to_arrays(self, key_fn: Any, value_fn: Any = None):
        """``EastDict.group_to_arrays`` — per-segment groups merged by
        native concat (key-order rows per group)."""
        from east.types.types import ArrayType
        from east.types.values.collections import EastDict

        if value_fn is None:
            value_fn = lambda _b, v: v  # noqa: E731
        project, (key_fn, value_fn) = self._project(("kv", key_fn), ("kv", value_fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.group_to_arrays(key_fn, value_fn)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.concat(y))
        return result if result is not None else EastDict(
            self.key_type, ArrayType(self.value_type))

    def group_to_sets(self, key_fn: Any, value_fn: Any = None):
        """``EastDict.group_to_sets`` — per-segment groups merged by union."""
        from east.types.types import SetType
        from east.types.values.collections import EastDict

        if value_fn is None:
            value_fn = lambda _b, v: v  # noqa: E731
        project, (key_fn, value_fn) = self._project(("kv", key_fn), ("kv", value_fn))
        result = None
        for segment in self._disjoint_segments(project):
            part = segment.group_to_sets(key_fn, value_fn)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.union(y))
        return result if result is not None else EastDict(
            self.key_type, SetType(self.value_type))

    def group_to_dicts(self, key_fn: Any, key2_fn: Any, value_fn: Any = None, combine: Any = None):
        """``EastDict.group_to_dicts`` — inner dicts merged per group;
        shared inner keys resolve through ``combine`` (or raise)."""
        from east.types.types import DictType
        from east.types.values.collections import EastDict

        if value_fn is None:
            value_fn = lambda _b, v: v  # noqa: E731
        project, (key_fn, key2_fn, value_fn) = self._project(
            ("kv", key_fn), ("kv", key2_fn), ("kv", value_fn))
        result = None
        inner = None
        for segment in self._disjoint_segments(project):
            part = segment.group_to_dicts(key_fn, key2_fn, value_fn, combine)
            if result is None:
                result = part
            else:
                if inner is None:
                    inner = _inner_dict_merge(result.value_type, combine)
                _merge_partial(result, part, inner)
        return result if result is not None else EastDict(
            self.key_type, DictType(self.key_type, self.value_type))


class Beast2SetFile(Beast2File, EastSet):
    """A beast2 v5 Set file: a first-class, read-only ``EastSet`` value
    mirroring the eager read surface (#560). Mutators raise.

    Membership decodes only the owning segment, found by a binary search
    over the segment fences — the same machinery as
    :class:`Beast2DictFile`'s keyed reads.
    """

    @property
    def element_type(self):
        """The set's element type."""
        return self.collection_type.value

    def __iter__(self):
        """Yield elements in stream order, one segment resident at a time
        (python-boundary convenience — stream :meth:`segments` for scans)."""
        for segment in self._iter_segments():
            yield from segment

    def has(self, value: Any) -> bool:
        """Whether ``value`` is a member (``EastSet.has``) — one fence
        search, at most one segment decode."""
        found, _ = self._require_pages()._core.get_key(value)
        return found

    def __contains__(self, value):
        found, _ = self._require_pages()._core.get_key(value)
        return found

    def range(self, from_: Any = None, to: Any = None):
        """The elements from the first at or past ``from_`` up to, and not
        including, the first at or past ``to`` (``EastSet.range``), read from
        the file at the cost of the range.

        Args:
            from_: Where the range starts: the whole element or, for a struct
                element, its first fields as a dict in any order. Left out,
                the file's first element.
            to: Where the range stops, written as ``from_`` is; the first
                element at or past it is not in the range. Left out, the range
                runs to the file's last element.

        Returns:
            A read-only set over the same open file, read as
            :meth:`Beast2DictFile.range` reads a dict's.

        Raises:
            EastTypeError: When a bound is no leading part of the element,
                naming its fields in order.
            ExpressionError: When a bound is written in a function's body:
                pass the file to the function, and take the range of its
                parameter.
        """
        from east.types.values.collections import _bound_traced

        if _bound_traced(from_) or _bound_traced(to):
            raise _traced_bound_refusal("range")
        return self._key_range(
            _file_range_end("from", self.element_type, from_),
            _file_range_end("to", self.element_type, to))

    def prefix(self, fields: Any):
        """The elements that begin with ``fields`` — the first fields of a
        struct element, as a dict (``EastSet.prefix``) — read from the file
        at the cost of the range, as :meth:`range` reads one.

        Args:
            fields: The element's first fields, in any order.

        Returns:
            A read-only set over the same open file, as :meth:`range` gives.

        Raises:
            EastTypeError: When ``fields`` is no leading part of the element,
                or the element is not a struct, or is ``None``.
            ExpressionError: When ``fields`` is written in a function's body:
                pass the file to the function, and take the prefix of its
                parameter.
        """
        from east.types.values.collections import _bound_traced

        if _bound_traced(fields):
            raise _traced_bound_refusal("prefix")
        return self._key_range(*_file_prefix_ends(self.element_type, fields))

    def min_key(self):
        """The least element as an Option (``EastSet.min_key``), read from
        the index: no segment is decoded."""
        return self._end_key(False)

    def max_key(self):
        """The greatest element as an Option (``EastSet.max_key``): the last
        segment is decoded and no other."""
        return self._end_key(True)

    # ----- Segment-streamed compute (issue #481 W4) ------------------------
    # Set folds stream disjointness-verified segments (the keyed-read
    # contract): the union of the segments IS the set, with no duplicate to
    # collapse, so per-segment results merge exactly.

    def for_each(self, fn: Any) -> None:
        """``EastSet.for_each`` — streams elements in East order."""
        for segment in self._disjoint_segments():
            segment.for_each(fn)

    def map(self, fn: Any, out: Any = None):
        """``EastSet.map`` over the whole file → Dict keyed by element."""
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            part = segment.map(fn, out=out)
            if result is None:
                result = part
                out = part.value_type
            else:
                _append_disjoint(result, part)
        return result if result is not None else EastDict(
            self.element_type, out if out is not None else self.element_type)

    def filter(self, predicate: Any):
        """``EastSet.filter`` over the whole file."""
        from east.types.values.collections import EastSet

        result = None
        for segment in self._disjoint_segments():
            part = segment.filter(predicate)
            if result is None:
                result = part
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(self.element_type)

    def filter_map(self, fn: Any, out: Any = None):
        """``EastSet.filter_map`` over the whole file → Dict."""
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            part = segment.filter_map(fn, out=out)
            if result is None:
                result = part
                out = part.value_type
            else:
                _append_disjoint(result, part)
        return result if result is not None else EastDict(
            self.element_type, out if out is not None else self.element_type)

    def first_map(self, fn: Any, out: Any = None):
        """``EastSet.first_map`` — East order, stopping at the first
        ``some``."""
        from east.types.values.primitives import east_null
        from east.types.values.structural import EastVariant

        for segment in self._disjoint_segments():
            hit = segment.first_map(fn, out=out)
            if hit.type == "some":
                return hit
        return EastVariant("none", east_null)

    def map_reduce(self, fn: Any, reduce: Any) -> Any:
        """``EastSet.map_reduce`` — first segment reduces natively, later
        segments continue the accumulator."""
        acc = None
        seeded = False
        for segment in self._disjoint_segments():
            if not seeded:
                acc = segment.map_reduce(fn, reduce)
                seeded = True
            else:
                acc = segment.reduce(lambda b, a, el: reduce(b, a, fn(b, el)), acc)
        if not seeded:
            raise ValueError("map_reduce on an empty set has no result (no identity element)")
        return acc

    def reduce(self, fn: Any, init: Any) -> Any:
        """``EastSet.reduce`` — one accumulator threads the segments in East
        order, exactly the eager fold."""
        from east.types.values._helpers import _fn_init

        fn, init = _fn_init("reduce", fn, init)
        acc = init
        for segment in self._disjoint_segments():
            acc = segment.reduce(fn, acc)
        return acc

    def scan(self, fn: Any, init: Any):
        """``EastSet.scan`` — order-dependent across segments, so one
        accumulator threads them in East order (each segment scans natively
        seeded with the previous segment's last accumulator) and the
        per-segment results extend one in-memory array: exactly
        ``load().scan(fn, init)``."""
        import east.types.values as _ev
        from east.types.values._helpers import _fn_init
        from east.types.values.collections import EastArray

        fn, init = _fn_init("scan", fn, init)
        result: Any = EastArray(_ev.type_of(init), [])
        acc = init
        for segment in self._disjoint_segments():
            part = segment.scan(fn, acc)
            if len(part):
                acc = part[len(part) - 1]
                result.extend(part)
        return result

    def sum(self, fn: Any = None) -> Any:
        """``EastSet.sum`` — one accumulator threads the segments."""
        from east.types.values.collections import _function_out_type, _numeric_zero_for

        acc = None
        for segment in self._disjoint_segments():
            if acc is None:
                acc = segment.sum(fn)
            else:
                proj = fn if fn is not None else (lambda _b, el: el)

                def step(b, a, el, *, _p=proj):  # noqa: ANN001, ANN202
                    return a + _p(b, el)
                acc = segment.reduce(step, acc)
        if acc is not None:
            return acc
        # Empty file: the zero is typed from the PROJECTION, as the eager
        # EastSet.sum types it (#450/#525).
        t = self.element_type if fn is None else _function_out_type(
            fn, [self.element_type])
        return _numeric_zero_for(t)

    def mean(self, fn: Any = None) -> float:
        """``EastSet.mean`` — widened total threads the segments; NaN when
        empty."""
        from east.types.values.collections import _float_proj, _function_out_type

        total = 0.0
        n = 0
        proj = None
        for segment in self._disjoint_segments():
            if proj is None:
                t2 = self.element_type if fn is None else _function_out_type(
                    fn, [self.element_type])
                proj = _float_proj(fn, t2)

            def step(b, a, el, *, _p=proj):  # noqa: ANN001, ANN202
                return a + _p(b, el)
            total = segment.reduce(step, total)
            n += len(segment)
        return total / float(n) if n else float("nan")

    def every(self, pred: Any = None) -> bool:
        """``EastSet.every`` — native short-circuit per segment."""
        if pred is None:
            if self.element_type.type != "Boolean":
                raise TypeError("every() without a predicate needs Boolean elements")
            pred = lambda _b, el: el  # noqa: E731
        return all(segment.every(pred) for segment in self._disjoint_segments())

    def some(self, pred: Any = None) -> bool:
        """``EastSet.some`` — native short-circuit per segment."""
        if pred is None:
            if self.element_type.type != "Boolean":
                raise TypeError("some() without a predicate needs Boolean elements")
            pred = lambda _b, el: el  # noqa: E731
        return any(segment.some(pred) for segment in self._disjoint_segments())

    def to_array(self, key: Any = None):
        """``EastSet.to_array`` — elements (or projections) in East order."""
        from east.types.values.collections import EastArray

        result = None
        for segment in self._disjoint_segments():
            part = segment.to_array(key)
            if result is None:
                result = part
            else:
                result.extend(part)
        return result if result is not None else EastArray(self.element_type, [])

    def to_set(self, fn: Any, out: Any = None):
        """``EastSet.to_set`` — per-segment sets unioned natively."""
        from east.types.values.collections import EastSet

        result = None
        for segment in self._disjoint_segments():
            part = segment.to_set(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(
            out if out is not None else self.element_type)

    def to_dict(self, key: Any, value: Any, combine: Any = None):
        """``EastSet.to_dict`` — per segment, with cross-segment collisions
        through ``combine`` (or the duplicate-key error, like eager)."""
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            part = segment.to_dict(key, value, combine)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, combine)
        return result if result is not None else EastDict(
            self.element_type, self.element_type)

    def flatten_to_array(self, fn: Any, out: Any = None):
        """``EastSet.flatten_to_array`` — concatenated in East element order."""
        from east.types.values.collections import EastArray

        result = None
        for segment in self._disjoint_segments():
            part = segment.flatten_to_array(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.extend(part)
        return result if result is not None else EastArray(
            out if out is not None else self.element_type, [])

    def flatten_to_set(self, fn: Any, out: Any = None):
        """``EastSet.flatten_to_set`` — per-segment unions."""
        from east.types.values.collections import EastSet

        result = None
        for segment in self._disjoint_segments():
            part = segment.flatten_to_set(fn, out=out)
            if result is None:
                result = part
                out = part.element_type
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(
            out if out is not None else self.element_type)

    def flatten_to_dict(self, fn: Any, combine: Any = None):
        """``EastSet.flatten_to_dict`` — merged with ``combine`` on shared
        keys (or the duplicate-key error)."""
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            part = segment.flatten_to_dict(fn, combine)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, combine)
        return result if result is not None else EastDict(
            self.element_type, self.element_type)

    def group_reduce(self, key: Any, initial: Any, fold: Any):
        """``EastSet.group_reduce`` — each segment's fold SEEDS its init from
        the running per-group accumulators: every element folds once, in
        East order, so the result is exactly the eager one."""
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            seeded = initial if result is None else (
                lambda b, gk, _acc=result, _init=initial: _acc.get_or_default(gk, _init(b, gk)))
            part = segment.group_reduce(key, seeded, fold)
            if result is None:
                result = part
            else:
                keys = part.to_array(lambda _b, _v, k: k, out=result.key_type)
                values = part.to_array(lambda _b, v: v, out=result.value_type)
                result.update_many(keys, values)
        return result if result is not None else EastDict(
            self.element_type, self.element_type)

    def group_fold(self, key: Any, initial: Any, fold: Any):
        """Deprecated alias for :meth:`group_reduce` (issue #535), mirroring
        the ``EastSet`` alias."""
        import warnings

        warnings.warn(
            "Beast2SetFile.group_fold is deprecated: the grouped fold is "
            "spelled group_reduce on every container (TS groupReduce). See "
            "issue #535.",
            DeprecationWarning,
            stacklevel=2,
        )
        return self.group_reduce(key, initial, fold)

    def group_size(self, key: Any):
        """``EastSet.group_size`` — count per group."""
        return self.to_dict(key, lambda _b, _el: 1, combine=lambda _b, x, y, _k: x + y)

    def group_sum(self, key: Any, fn: Any = None):
        """``EastSet.group_sum`` — element-order-exact via the seeded
        :meth:`group_reduce`."""
        from east.types.values.collections import _function_out_type, _numeric_zero_for

        proj = fn if fn is not None else (lambda _b, el: el)
        t2 = _function_out_type(proj, [self.element_type])
        zero = _numeric_zero_for(t2)
        return self.group_reduce(key, lambda _b, _k: zero, lambda b, acc, el: acc + proj(b, el))

    def group_mean(self, key: Any, fn: Any = None):
        """``EastSet.group_mean`` — the eager sum/count/divide composition."""
        from east.namespace import East
        from east.types.types import FloatType
        from east.types.values.collections import _float_proj, _function_out_type

        t2 = self.element_type if fn is None else _function_out_type(
            fn, [self.element_type])
        proj = _float_proj(fn, t2)
        sums = self.group_reduce(key, lambda _b, _k: 0.0, lambda b, acc, el: acc + proj(b, el))
        counts = self.group_size(key).map(lambda _b, c: East.Integer.to_float(c), out=FloatType)
        # Nothing to divide on the empty path — and its degenerate inferred
        # types would make the (never-run) combine fail to capture, which the
        # capture's loud contract surfaces (#543).
        if len(sums) or len(counts):
            sums.merge_all(counts, lambda _b, s, c, _k: s / c, lambda _b, _k: 0.0)
        return sums

    def group_every(self, key: Any, pred: Any):
        """``EastSet.group_every`` — per group: all members satisfy."""
        return self.group_reduce(key, lambda _b, _k: True, lambda b, acc, el: acc & pred(b, el))

    def group_some(self, key: Any, pred: Any):
        """``EastSet.group_some`` — per group: any member satisfies."""
        return self.group_reduce(key, lambda _b, _k: False, lambda b, acc, el: acc | pred(b, el))

    def group_to_arrays(self, key: Any, value: Any = None):
        """``EastSet.group_to_arrays`` — per-segment groups merged by native
        concat (East element order per group)."""
        from east.types.types import ArrayType
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            part = segment.group_to_arrays(key, value)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.concat(y))
        return result if result is not None else EastDict(
            self.element_type, ArrayType(self.element_type))

    def group_to_sets(self, key: Any, value: Any = None):
        """``EastSet.group_to_sets`` — per-segment groups merged by union."""
        from east.types.types import SetType
        from east.types.values.collections import EastDict

        result = None
        for segment in self._disjoint_segments():
            part = segment.group_to_sets(key, value)
            if result is None:
                result = part
            else:
                _merge_partial(result, part, lambda _b, x, y: x.union(y))
        return result if result is not None else EastDict(
            self.element_type, SetType(self.element_type))

    def group_to_dicts(self, key: Any, key2: Any, value: Any = None, combine: Any = None):
        """``EastSet.group_to_dicts`` — inner dicts merged per group."""
        from east.types.types import DictType
        from east.types.values.collections import EastDict

        result = None
        inner = None
        for segment in self._disjoint_segments():
            part = segment.group_to_dicts(key, key2, value, combine)
            if result is None:
                result = part
            else:
                if inner is None:
                    inner = _inner_dict_merge(result.value_type, combine)
                _merge_partial(result, part, inner)
        return result if result is not None else EastDict(
            self.element_type, DictType(self.element_type, self.element_type))

    def union(self, other):
        """``EastSet.union`` — ``other`` plus every segment, unioned
        natively (the result is the caller's to hold)."""
        result = other.copy()
        for segment in self._disjoint_segments():
            result.union_in_place(segment)
        return result

    def intersection(self, other):
        """``EastSet.intersection`` — per-segment native intersections
        unioned."""
        from east.types.values.collections import EastSet

        result = None
        for segment in self._disjoint_segments():
            part = segment.intersection(other)
            if result is None:
                result = part
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(self.element_type)

    def difference(self, other):
        """``EastSet.difference`` — the file's elements not in ``other``."""
        from east.types.values.collections import EastSet

        result = None
        for segment in self._disjoint_segments():
            part = segment.difference(other)
            if result is None:
                result = part
            else:
                result.union_in_place(part)
        return result if result is not None else EastSet(self.element_type)

    def symmetric_difference(self, other):
        """``EastSet.symmetric_difference`` — elements in exactly one side."""
        left = self.difference(other)
        right = other.copy()
        for segment in self._disjoint_segments():
            right = right.difference(segment)
        left.union_in_place(right)
        return left

    def is_subset_of(self, other) -> bool:
        """``EastSet.is_subset_of`` — every segment checks natively,
        short-circuiting."""
        return all(segment.is_subset_of(other) for segment in self._disjoint_segments())

    def is_superset_of(self, other) -> bool:
        """``EastSet.is_superset_of`` — whether the file covers every element
        of ``other``.

        Each segment removes what it covers from the outstanding remainder
        (one native SetDiff per segment), so the scan stops as soon as the
        remainder empties. The emptiness test sits AFTER each diff and once
        before the loop, so a covered ``other`` never costs the decode of the
        following segment, and an empty ``other`` decodes nothing at all."""
        remaining = other.copy()
        if not len(remaining):
            return True
        for segment in self._disjoint_segments():
            remaining = remaining.difference(segment)
            if not len(remaining):
                return True
        return False

    def is_disjoint_from(self, other) -> bool:
        """``EastSet.is_disjoint_from`` — per segment, short-circuiting."""
        return all(segment.is_disjoint_from(other) for segment in self._disjoint_segments())


# Every in-place operation the eager base classes offer refuses on the file
# classes — the file is a read-only view, and the inherited method would
# otherwise mutate a throwaway in-memory conversion, silently. Derived
# python-protocol mutators (MutableSequence's `+=` runs through `extend`)
# route through these and refuse too.
for _mutator in ("push_last", "push_first", "append", "prepend", "pop_last",
                 "pop_first", "update", "merge", "merge_all", "sort_in_place",
                 "reverse_in_place", "extend", "insert", "pop", "remove", "clear",
                 "__setitem__", "__delitem__"):
    setattr(Beast2ArrayFile, _mutator, _refuse_mutation(_mutator))
for _mutator in ("add", "discard", "remove", "clear", "insert", "delete",
                 "try_insert", "try_delete", "union_in_place"):
    setattr(Beast2SetFile, _mutator, _refuse_mutation(_mutator))
for _mutator in ("__setitem__", "__delitem__", "insert", "get_or_insert",
                 "insert_or_update", "update", "swap", "delete", "try_delete",
                 "pop", "clear", "update_many", "merge", "merge_all",
                 "union_in_place"):
    setattr(Beast2DictFile, _mutator, _refuse_mutation(_mutator))
del _mutator

_FILE_KINDS = {"Array": Beast2ArrayFile, "Set": Beast2SetFile, "Dict": Beast2DictFile}


class Beast2FileWriter:
    """Managed write access: hand it batches or whole collections in any mix;
    it writes the canonical segments and the index.

    Every element goes through :class:`Beast2ElementWriter`, so the file is
    the canonical blob for the value its batches add up to — byte-identical
    to :func:`encode_beast2_paged_for` of that value, whatever the batching —
    and segment size is bounded by the cut rule's byte bounds, however wide
    the rows. A row is at most 64 MiB, and a longer one is refused, as
    :class:`Beast2ElementWriter` refuses it. Set and Dict batches must continue
    strictly ascending from the last element written.

    Opened by ``open_beast2_file(path, T, mode="w")`` (or use
    :func:`write_beast2_file` for a value you already hold whole). Writer
    memory is one open segment regardless of total size. Close via ``with``
    or :meth:`close` — the index and footer are written on close.
    """

    def __init__(self, path, collection_type, *, codec: str = "deflate"):
        _check_segmented(collection_type)
        self.collection_type = collection_type
        """The declared root collection type (Array/Set/Dict)."""
        self.path = os.fspath(path)
        """The file being written."""
        self._file = open(self.path, "wb")  # noqa: SIM115 — the writer owns the handle
        try:
            self._writer = Beast2ElementWriter(collection_type, self._file, codec=codec,
                                               parallel=True)
        except BaseException:
            self._file.close()
            raise
        self._closed = False

    @property
    def segments(self) -> int:
        """Segments closed so far; the open one is not counted until it
        closes."""
        return self._writer.segments

    def write(self, batch) -> None:
        """Append ``batch`` — an East collection of the declared type, or the
        matching python builtin (list/tuple, dict, set)."""
        if self._closed:
            raise ValueError("write() after close()")
        self._writer.add_all(self._coerce(batch))

    def close(self) -> None:
        """Write the terminator, index and footer, then close the file.
        Idempotent."""
        if not self._closed:
            self._closed = True
            try:
                self._writer.close()
            finally:
                self._file.close()

    def __enter__(self) -> Beast2FileWriter:
        return self

    def __exit__(self, exc_type, *exc) -> None:
        if exc_type is not None:
            # Same contract as Beast2Writer.__exit__: never mask the
            # in-flight error with a finish failure.
            self._closed = True
            self._file.close()
            return
        self.close()

    def _coerce(self, batch):
        from east.types.values.collections import EastArray, EastDict, EastSet

        kind = self.collection_type.type
        if kind == "Array" and isinstance(batch, (list, tuple)):
            return EastArray(self.collection_type.value, list(batch))
        if kind == "Dict" and isinstance(batch, dict):
            return EastDict(
                self.collection_type.value["key"], self.collection_type.value["value"], batch
            )
        if kind == "Set" and isinstance(batch, (set, frozenset)):
            return EastSet(self.collection_type.value, batch)
        return batch


def open_beast2_file(path, collection_type=None, mode: str = "r", *,
                     project=None, codec: str = "deflate"):
    """Open a beast2 v5 collection file, managed end to end.

    Read mode returns the root-kind flavor of :class:`Beast2File`
    (:class:`Beast2ArrayFile` / :class:`Beast2DictFile` /
    :class:`Beast2SetFile`) over an owned mmap; write mode returns a
    :class:`Beast2FileWriter` that writes the canonical segments.

    Args:
        path: The file to open.
        collection_type: The root Array/Set/Dict type. Optional when reading —
            a v5 file is self-describing, so the header supplies it; when
            given it is validated against the header and a mismatch fails at
            open instead of decoding garbage. Required for write mode.
        mode: ``"r"`` (default) or ``"w"``.
        project: Read mode only — an explicit column projection (#599): a
            SUBSET of the wire type (struct fields subset by name at any
            depth; variant case lists must match exactly though payloads may
            project; Dict keys, Set elements, primitives, Vector and Matrix
            must be identical). Every read then materializes only the
            projected fields — skipped fields are parsed-and-hopped, never
            built — and the file behaves as a collection of the projected
            type (``collection_type`` keeps its ordinary meaning and is
            still validated against the wire type when given). A projected
            field absent from the wire type raises ``ValueError`` naming the
            field and the wire's fields. ``find_sorted_*`` refuse under a
            projection (the file is sorted by whole elements).
        codec: Write mode only — segment codec, ``"deflate"`` (default) or
            ``"none"``.

    Returns:
        A :class:`Beast2File` flavor (read) or :class:`Beast2FileWriter`
        (write); both are context managers.
    """
    if mode == "r":
        if codec != "deflate":
            raise ValueError("codec is a write-mode option")
        resolved = project if project is not None else (
            collection_type if collection_type is not None else read_beast2_type(path))
        kind = _check_segmented(resolved)
        return _FILE_KINDS[kind](path, collection_type, project=project)
    if mode == "w":
        if project is not None:
            raise ValueError("open_beast2_file: project= is a read-mode option")
        if collection_type is None:
            raise ValueError(
                "open_beast2_file: write mode requires collection_type — only "
                "an existing file can supply its own type"
            )
        return Beast2FileWriter(path, collection_type, codec=codec)
    raise ValueError(f"open_beast2_file mode must be 'r' or 'w', not {mode!r}")


def write_beast2_file(path, collection_type, value, *, codec: str = "deflate") -> None:
    """Write ``value`` (a collection of the declared type, of any size) to
    ``path`` as one indexed v5 file — the canonical blob for the value, so the
    result pages well and is byte-identical to what every runtime writes for
    it. One call, no knobs needed. An element of more than 64 MiB is refused,
    as :class:`Beast2ElementWriter` refuses it.

    Args:
        path: The file to create (overwritten if present).
        collection_type: The root Array/Set/Dict type.
        value: The collection to write.
        codec: Segment codec, ``"deflate"`` (default) or ``"none"``.
    """
    with Beast2FileWriter(path, collection_type, codec=codec) as writer:
        writer.write(value)


# ── Segment manifests ─────────────────────────────────────────────────────
#
# A collection held as standalone segment blobs and a manifest naming them,
# the form e3 stores a collection in. A manifest directory is the manifest's
# file and, in `<file>.segments/`, every object it names — the header and
# each segment — as `<sha256>.beast2`. east-c reads and writes it, so a
# directory written here is the one east-c and TypeScript write for the same
# value.


class Beast2ManifestWriter:
    """Write a collection as a manifest directory, one element at a time.

    Elements go in as :class:`Beast2ElementWriter` takes them, in canonical
    order, and the segments are the ones it cuts: each is written to
    ``<path>.segments/`` as a standalone blob under the header they share,
    named by its SHA-256, and :meth:`close` writes the manifest naming them
    to ``path``. The directory is a function of the value — the one east-c
    and TypeScript write for it. A writer left by an exception writes no
    manifest. Memory is one open segment; east-c's writer does every byte.
    """

    def __init__(self, collection_type, path, *, codec: str = "deflate"):
        _check_segmented(collection_type)
        self.collection_type = collection_type
        """The declared root collection type (Array/Set/Dict)."""
        self.path = os.fspath(path)
        """The manifest's file; the objects it names go in ``<path>.segments/``."""
        self._core = _Beast2ManifestWriterCore(collection_type, self.path, codec)
        self._closed = False

    @property
    def segments(self) -> int:
        """Segments written so far; the open one is not counted until it
        closes."""
        return self._core.segments()

    def add(self, element) -> None:
        """Add one element — for a Dict, a ``(key, value)`` pair. A Set
        element or Dict key that does not ascend strictly from the last is
        refused; an element that fails to encode, or is longer than 64 MiB,
        leaves the writer as it was, and a segment that cannot be written ends
        it."""
        if self._closed:
            raise ValueError("add() after close()")
        self._core.add(element)

    def add_all(self, batch) -> None:
        """Add every element of ``batch`` — a value of the declared
        collection type — in its order, as :meth:`add` would one by one. The
        loop runs in east-c."""
        if self._closed:
            raise ValueError("add_all() after close()")
        self._core.add_all(batch)

    def close(self) -> None:
        """Write the open segment, then the manifest. Idempotent."""
        if not self._closed:
            self._closed = True
            self._core.finish()

    def __enter__(self) -> Beast2ManifestWriter:
        return self

    def __exit__(self, exc_type, *exc) -> None:
        if exc_type is not None:
            # Same contract as Beast2Writer.__exit__: never mask the
            # in-flight error with a finish failure — and no manifest names
            # a collection that did not finish.
            self._closed = True
            return
        self.close()


def read_beast2_manifest(source):
    """The segment manifest ``source`` holds, or ``None`` when it holds
    anything else — a value, another root type, or a struct of the
    manifest's shape carrying another kind. TypeScript's
    ``readBeast2Manifest``: a blob that turns out to be a value is read no
    further than its type section.

    Args:
        source: A path (a manifest's file), or any buffer (``bytes``,
            ``bytearray``, ``memoryview``, an ``mmap``).

    Returns:
        The manifest — a struct of ``kind``, ``level``, ``type`` (the
        collection's type, as an East type value), ``rule``, ``header`` and
        ``entries``, each entry ``{hash, fence, count, bytes}`` — or ``None``.

    Raises:
        ValueError: When the data is typed as a manifest but does not decode
            as one, or names manifests rather than segments.
    """
    if isinstance(source, (str, os.PathLike)):
        path = os.fspath(source)
        with open(path, "rb") as f:
            if os.fstat(f.fileno()).st_size == 0:
                return None
            with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
                try:
                    return _read_manifest(mm)
                except ValueError as exc:
                    raise ValueError(f"{path}: {exc}") from None
    return _read_manifest(_as_buffer(source))


def load_beast2_manifest(path, collection_type=None):
    """Decode the whole collection a manifest directory holds — the value
    its segments spliced into one blob decode to — segment by segment inside
    east-c, each segment file mapped only while it decodes.

    Args:
        path: The manifest's file; its segments are read from
            ``<path>.segments/``.
        collection_type: The root Array/Set/Dict type. Optional — a manifest
            records its type; when given it must be that one, and a mismatch
            fails before anything decodes.

    Returns:
        The collection.

    Raises:
        ValueError: When ``path`` holds no manifest, the types differ, or a
            segment is missing or malformed.
    """
    return _decode_manifest_dir(collection_type, os.fspath(path))


# ── Splice: merge v5 files without re-encoding (issue #484) ───────────────
#
# A self-contained segment's bytes are position-independent by design (REF
# deltas are relative and never cross a segment boundary), so merging N files
# is: keep one header, byte-copy every source's segment-frame range, write one
# terminator and one merged index. No value ever decodes or re-encodes.
#
# east-c owns every byte of container grammar — `_beast2_splice_extents`
# parses each source's geometry and `_beast2_splice_tail` builds the merged
# terminator + index + footer, both composed from the same internals the C
# readers and writers use. Python owns only the file descriptors: open,
# sendfile, rename, and errors that name the offending path.


def _copy_range(dest_file, src_file, start: int, count: int) -> None:
    """Append ``count`` bytes from ``src_file`` at ``start`` to ``dest_file``.

    ``os.sendfile`` keeps the copy in the kernel where the platform has it
    (Linux/BSD/macOS); elsewhere — or on fd pairs that refuse it — a chunked
    seek-and-read loop does the same work portably. ``dest_file`` must be
    unbuffered so python-side writes and fd-level copies stay in sync.
    """
    remaining = count
    offset = start
    if hasattr(os, "sendfile"):
        try:
            while remaining:
                sent = os.sendfile(dest_file.fileno(), src_file.fileno(), offset, remaining)
                if sent == 0:
                    raise ValueError("unexpected end of source during splice")
                offset += sent
                remaining -= sent
            return
        except OSError:
            pass  # sendfile unsupported for this fd pair — fall back
    src_file.seek(offset)
    while remaining:
        chunk = src_file.read(min(remaining, 1 << 20))
        if not chunk:
            raise ValueError("unexpected end of source during splice")
        dest_file.write(chunk)
        remaining -= len(chunk)


def splice_beast2_files(path, collection_type, sources, *, verify: bool = False) -> tuple[int, int]:
    """Merge indexed v5 collection files into one, by byte copy.

    Keeps the first source's header, copies every source's segment frames
    through untouched (``os.sendfile`` — no decode, no re-encode), and writes
    one merged trailing index. The output is structurally indistinguishable
    from a single writer's file; row order is source order. Set/Dict sources
    must ascend disjointly in source order — segments concatenate into the
    canonical value, and a splice whose sources overlap produces a blob the
    strict readers reject as corrupt.

    ``sources`` is a sequence or any iterable of paths, **consumed lazily** —
    pass a generator that yields each shard as it completes and the
    destination grows incrementally. The destination is written to a
    temporary sibling and renamed on success, so it is complete or absent.

    Every source must be v5, indexed, self-contained, carry no source map,
    and declare a byte-identical type section; violations fail naming the
    offending path.

    Args:
        path: The destination file (overwritten if present).
        collection_type: The root Array/Set/Dict type of every source.
        sources: Paths of the files to merge, in order.
        verify: When True, run east-c's sequential segment reader over the
            finished destination — the whole-stream validator (frames,
            terminator, index consistency) at O(one segment) memory.

    Returns:
        ``(segment_count, element_count)`` of the merged file.
    """
    _check_segmented(collection_type)
    dest = os.fspath(path)
    tmp = dest + ".splice-tmp"
    ref_prefix: bytes | None = None
    ref_path: str | None = None
    offsets: list[int] = []
    counts: list[int] = []
    dest_file = None
    written = 0
    try:
        for source in sources:
            src_path = os.fspath(source)
            with open(src_path, "rb") as src_file:
                if os.fstat(src_file.fileno()).st_size == 0:
                    raise ValueError(f"{src_path}: Data too short for Beast2 format: 0 bytes")
                with mmap.mmap(src_file.fileno(), 0, access=mmap.ACCESS_READ) as mm:
                    try:
                        extents = _beast2_splice_extents(mm)
                    except ValueError as exc:
                        raise ValueError(f"{src_path}: {exc}") from None
                    if not extents["self_contained"]:
                        raise ValueError(
                            f"{src_path}: blob has cross-segment aliasing — splice "
                            "requires self-contained segments (the writer default)"
                        )
                    if not extents["source_map_empty"]:
                        raise ValueError(
                            f"{src_path}: blob carries a source map — splice supports "
                            "data collections only"
                        )
                    prefix_end = extents["prefix_end"]
                    prefix = bytes(mm[8:prefix_end])
                    if ref_prefix is None:
                        ref_prefix, ref_path = prefix, src_path
                        dest_file = open(tmp, "wb", buffering=0)  # noqa: SIM115 — outlives the loop; closed in finally
                        dest_file.write(bytes(mm[:prefix_end]))
                        written = prefix_end
                    elif prefix != ref_prefix:
                        raise ValueError(
                            f"{src_path}: type section differs from {ref_path} — "
                            "splice sources must share one declared type"
                        )
                shift = written - prefix_end
                span = extents["segments_end"] - prefix_end
                if span:
                    _copy_range(dest_file, src_file, prefix_end, span)
                    written += span
                offsets.extend(o + shift for o in extents["offsets"])
                counts.extend(extents["counts"])
        if dest_file is None:
            raise ValueError("splice_beast2_files: at least one source is required")

        dest_file.write(_beast2_splice_tail(offsets, counts, written))
        dest_file.close()
        dest_file = None
        os.replace(tmp, dest)
    except BaseException:
        if dest_file is not None:
            dest_file.close()
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise

    if verify:
        with open(dest, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
            total = 0
            for segment in iter_beast2_segments_for(collection_type)(mm):
                total += len(segment)
            if total != sum(counts):
                raise ValueError(
                    f"splice verification failed: decoded {total} elements, "
                    f"index says {sum(counts)}"
                )
    return len(offsets), sum(counts)


# ── Fork-parallel writes (issue #484) ─────────────────────────────────────
#
# Shards are for CPUs and live for minutes; segments are for memory and live
# forever: N workers each write a private temp shard and the parent splices
# them, in partition order, into ONE file — the same file however many
# processes wrote it, since each partition's segments are cut canonically from
# the partition's start. Where the platform has fork (Linux, macOS)
# the workers are forked processes, so whatever expensive context `produce`
# closes over is inherited copy-on-write and east-c's single-threadedness is
# never in play — each child owns a whole address space. Where it doesn't
# (Windows), the same contract runs inline, sequentially: identical output,
# no parallelism to lose.


def _produce_batches(produce, partition):
    """Normalize ``produce``'s result: one East collection is one batch."""
    from east.types.values.collections import EastArray, EastDict, EastSet

    result = produce(partition)
    if isinstance(result, (EastArray, EastDict, EastSet, list, tuple, dict, set, frozenset)):
        return [result]
    return result


def _write_one_shard(shard_path, collection_type, produce, partition, codec):
    with Beast2FileWriter(shard_path, collection_type, codec=codec) as writer:
        for batch in _produce_batches(produce, partition):
            writer.write(batch)


def _forked_shards(dest, collection_type, partitions, produce, processes, codec):
    """Yield each partition's finished shard path, in partition order.

    Runs up to ``processes`` forked children at once; a child writes its shard
    then ``os._exit(0)``, or writes its traceback to a ``.err`` sidecar and
    exits 1. The generator launches queued partitions as slots free and blocks
    only when the next-in-order shard is not yet done, so splicing overlaps
    the remaining children's work. Any child failure raises after terminating
    the rest; the caller cleans up files.
    """
    import contextlib
    import signal

    running: dict[int, int] = {}  # pid -> partition index
    done: set[int] = set()
    next_index = 0
    launched = 0

    def shard_path(i: int) -> str:
        return f"{dest}.shard{i}.tmp"

    def launch(i: int) -> None:
        nonlocal launched
        pid = os.fork()
        if pid == 0:
            # Child: never return into the parent's control flow, never run
            # its buffered-IO flushes or cleanup — os._exit only.
            code = 1
            try:
                _write_one_shard(shard_path(i), collection_type, produce,
                                 partitions[i], codec)
                code = 0
            except BaseException:
                import traceback

                try:
                    with open(shard_path(i) + ".err", "w") as err:
                        traceback.print_exc(file=err)
                except OSError:
                    pass
            finally:
                os._exit(code)
        running[pid] = i
        launched += 1

    def reap_one() -> None:
        pid, status = os.waitpid(-1, 0)
        i = running.pop(pid)
        failed = not (os.WIFEXITED(status) and os.WEXITSTATUS(status) == 0)
        if failed:
            for other in running:
                with contextlib.suppress(ProcessLookupError):
                    os.kill(other, signal.SIGTERM)
            while running:
                gone, _ = os.waitpid(-1, 0)
                running.pop(gone, None)
            detail = f"partition {i} "
            if os.WIFSIGNALED(status):
                detail += f"died with signal {os.WTERMSIG(status)}"
            else:
                detail += f"exited with status {os.WEXITSTATUS(status)}"
            err_path = shard_path(i) + ".err"
            if os.path.exists(err_path):
                with open(err_path) as err:
                    detail += ":\n" + err.read()
            raise RuntimeError(f"write_beast2_file_parallel: {detail}")
        done.add(i)

    try:
        while next_index < len(partitions):
            while launched < len(partitions) and len(running) < processes:
                launch(launched)
            if next_index in done:
                yield shard_path(next_index)
                next_index += 1
                continue
            reap_one()
    finally:
        # A failure (or an abandoned generator) must not leak children.
        for pid in list(running):
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGTERM)
        while running:
            try:
                gone, _ = os.waitpid(-1, 0)
            except ChildProcessError:
                break
            running.pop(gone, None)


def write_beast2_file_parallel(path, collection_type, partitions, produce, *,
                               processes: int | None = None, strategy: str = "auto",
                               codec: str = "deflate", keep_shards: bool = False,
                               verify: bool = False) -> tuple[int, int]:
    """Write one indexed v5 file from partitioned work, in parallel where the
    platform allows.

    ``produce(partition)`` runs once per partition and returns the batches for
    that partition's rows — an iterable of East collections (or python
    builtins), or a single collection meaning one batch. Each partition writes
    a private temp shard through a managed writer, and the shards splice —
    **in partition order**, incrementally, as they finish — into ``path``.
    Each partition's segments are cut canonically from the partition's start,
    so the file is the same however many processes wrote it, and differs from
    the canonical blob of the whole value only in the segments where two
    partitions meet.

    On POSIX (Linux, macOS) the partitions run in **forked** children, so any
    expensive context ``produce`` closes over is built once, pre-fork, and
    inherited copy-on-write — and east-c needs no thread safety, because each
    child owns a whole process. Call before starting any threads. On Windows
    the same contract runs inline, sequentially.

    Args:
        path: The destination file (overwritten if present).
        collection_type: The root Array/Set/Dict type.
        partitions: The work descriptors, one per shard; any sequence.
        produce: ``produce(partition) -> batches``; runs in the worker.
        processes: Maximum concurrent children (default: CPU count, capped at
            the partition count). Ignored by the inline strategy.
        strategy: ``"auto"`` (default — fork where available, else inline),
            ``"fork"`` (error where unavailable), or ``"inline"``.
        codec: Segment codec, ``"deflate"`` (default) or ``"none"``.
        keep_shards: Leave the per-partition shard files behind (debugging).
        verify: Re-walk the spliced result with east-c's sequential reader.

    Returns:
        ``(segment_count, element_count)`` of the finished file.
    """
    parts = list(partitions)
    if not parts:
        raise ValueError("write_beast2_file_parallel: at least one partition is required")
    if strategy not in ("auto", "fork", "inline"):
        raise ValueError(f"strategy must be 'auto', 'fork' or 'inline', not {strategy!r}")
    has_fork = hasattr(os, "fork")
    if strategy == "fork" and not has_fork:
        raise ValueError(
            "strategy='fork' needs os.fork (Linux/macOS); this platform runs "
            "strategy='inline'"
        )
    use_fork = has_fork if strategy == "auto" else strategy == "fork"
    dest = os.fspath(path)

    shard_paths = [f"{dest}.shard{i}.tmp" for i in range(len(parts))]
    try:
        if use_fork:
            workers = min(len(parts), processes or os.cpu_count() or 4)
            sources = _forked_shards(dest, collection_type, parts, produce, workers, codec)
        else:

            def _inline():
                for i, partition in enumerate(parts):
                    _write_one_shard(shard_paths[i], collection_type, produce, partition, codec)
                    yield shard_paths[i]

            sources = _inline()
        result = splice_beast2_files(dest, collection_type, sources, verify=verify)
    except BaseException:
        for shard in shard_paths:
            for leftover in (shard, shard + ".err"):
                if os.path.exists(leftover):
                    os.unlink(leftover)
        raise
    if not keep_shards:
        for shard in shard_paths:
            if os.path.exists(shard):
                os.unlink(shard)
    return result


__all__ = [
    "Beast2DecodeOptions",
    "Beast2Writer",
    "Beast2ElementWriter",
    "Beast2RunSorter",
    "FOLD_TABLE_MAX_KEYS",
    "FOLD_TABLE_MAX_KEY_BYTES",
    "RUN_MAX_COUNT",
    "RUN_MAX_BYTES",
    "encode_beast2_for",
    "decode_beast2_for",
    "encode_beast2_with_header_for",
    "decode_beast2_with_header_for",
    "encode_beast2_v5_for",
    "encode_beast2_segments_for",
    "encode_beast2_paged_for",
    "SEGMENT_MIN_COUNT",
    "SEGMENT_TARGET_COUNT",
    "SEGMENT_MAX_COUNT",
    "SEGMENT_MIN_BYTES",
    "SEGMENT_TARGET_BYTES",
    "SEGMENT_MAX_BYTES",
    "SEGMENT_RULE_KEYED",
    "SEGMENT_RULE_ARRAY",
    "iter_beast2_segments_for",
    "read_beast2_index",
    "read_beast2_type",
    "Beast2Pages",
    "open_beast2_pages_for",
    "Beast2File",
    "Beast2ArrayFile",
    "Beast2DictFile",
    "Beast2SetFile",
    "Beast2FileWriter",
    "open_beast2_file",
    "write_beast2_file",
    "write_beast2_file_parallel",
    "splice_beast2_files",
    "Beast2ManifestWriter",
    "read_beast2_manifest",
    "load_beast2_manifest",
    "BEAST2_MAGIC_BYTES",
    "BEAST2_V4_MAGIC",
    "BEAST2_V5_MAGIC",
]
