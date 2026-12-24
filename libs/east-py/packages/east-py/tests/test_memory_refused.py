# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
"""Memory refused to east-c is raised, never answered with less.

What adds to an east-c collection returns nothing: refused memory, it leaves
out what it could not hold and notes the refusal (``east/arena.h``). A value
that crosses either way after one may be short, so the crossing raises, and the
note goes with it: the call that comes next is not failed by it.

The refusal is noted here through ``east_memory_refuse``, the library's own
entry, so that each crossing is met by one without a process that has run out.
"""

import ctypes
from collections.abc import Callable
from pathlib import Path

import east._eastc_bridge as bridge
import pytest
from east.serialization._beast2_eastc import _Beast2ElementWriterCore, _Beast2ManifestWriterCore

from east import East
from east.runtime.errors import EastError
from east.serialization.beast2 import (
    decode_beast2_with_header_for,
    encode_beast2_paged_for,
    encode_beast2_with_header_for,
)
from east.serialization.csv import decode_csv_for, encode_csv_for
from east.serialization.east_parser import parse_east
from east.serialization.east_printer import print_east
from east.serialization.json import decode_json_for, encode_json_for
from east.types.types import ArrayType, DictType, IntegerType, SetType, StringType, StructType
from east.types.values.collections import EastArray, EastDict, EastSet

INTS = ArrayType(IntegerType)
ROWS = ArrayType(StructType([("k", IntegerType), ("s", StringType)]))
ROW_VALUES = [{"k": 1, "s": "a"}, {"k": 2, "s": "b"}]


def _refuse() -> Callable[[], None]:
    """east-c's ``east_memory_refuse``, from the library the bridge is linked to."""
    beside = Path(bridge.__file__).parent
    for library in sorted(beside.glob("*east*c*")):
        if library.suffix not in {".so", ".dylib", ".dll"} or "bridge" in library.name:
            continue
        note = getattr(ctypes.CDLL(str(library)), "east_memory_refuse", None)
        if note is not None:
            note.restype = None
            return note
    pytest.fail("east-c's shared library is not beside the bridge")


@pytest.fixture(name="refuse")
def refuse_fixture() -> Callable[[], None]:
    return _refuse()


def _set_in(elements: EastSet) -> None:
    elements.add(9)


def _entry_in(entries: EastDict) -> None:
    entries[9] = "i"


ARRAY = EastArray(IntegerType, [1, 2, 3])
SET = EastSet(IntegerType, [1, 2, 3])
DICT = EastDict(IntegerType, StringType, {1: "a", 2: "b"})
SIZE = East.function([INTS], IntegerType, lambda b, xs: xs.size())

INTO_C: dict[str, Callable[[], object]] = {
    "an Array built": lambda: EastArray(IntegerType, [1, 2, 3]),
    "a Set built": lambda: EastSet(IntegerType, [1, 2, 3]),
    "a Dict built": lambda: EastDict(IntegerType, StringType, {1: "a"}),
    "an element pushed": lambda: EastArray(IntegerType, []).push_last(1),
    "elements appended": lambda: EastArray(IntegerType, []).extend([1, 2]),
    "an element added": lambda: _set_in(EastSet(IntegerType, [])),
    "an entry set": lambda: _entry_in(EastDict(IntegerType, StringType, {})),
    "a list written as beast2": lambda: encode_beast2_with_header_for(INTS)([1, 2, 3]),
    "a list written in segments": lambda: encode_beast2_paged_for(INTS)([1, 2, 3]),
    "a set written as beast2": lambda: encode_beast2_with_header_for(SetType(IntegerType))({1, 2}),
    "a dict written as beast2": lambda: encode_beast2_with_header_for(
        DictType(IntegerType, StringType))({1: "a"}),
    "rows written as JSON": lambda: encode_json_for(ROWS)(ROW_VALUES),
    "rows written as CSV": lambda: encode_csv_for(ROWS)(ROW_VALUES),
    "an Array written as East text": lambda: print_east(ARRAY, INTS),
}

OUT_OF_C: dict[str, Callable[[], object]] = {
    "beast2 read": lambda: decode_beast2_with_header_for(INTS)(BLOB),
    "JSON read": lambda: decode_json_for(INTS)(b'["1","2","3"]'),
    "CSV read": lambda: decode_csv_for(ROWS)(b"k,s\n1,a\n2,b\n"),
    "East text read": lambda: parse_east(INTS, "[1, 2, 3]"),
    "a Set iterated": lambda: list(SET),
    "a Dict iterated": lambda: list(DICT.items()),
    "an element read": lambda: ARRAY[0],
}

BLOB = encode_beast2_with_header_for(INTS)([1, 2, 3])


@pytest.mark.parametrize("crossing", [*INTO_C, *OUT_OF_C])
def test_a_value_does_not_cross_short(crossing: str, refuse: Callable[[], None]) -> None:
    """A value that crosses after a refusal raises; the next one crosses."""
    cross = {**INTO_C, **OUT_OF_C}[crossing]
    refuse()
    with pytest.raises(MemoryError, match="out of memory"):
        cross()
    cross()


@pytest.mark.parametrize("method", ["map", "concat", "to_set", "reverse", "compiled"])
def test_an_eager_method_does_not_answer_short(method: str, refuse: Callable[[], None]) -> None:
    """A builtin run by an eager method, and a compiled function, fail as they
    do in a program; the next one answers."""
    run: Callable[[], object] = {
        "map": lambda: ARRAY.map(lambda b, x: x + 1),
        "concat": lambda: ARRAY.concat(ARRAY),
        "to_set": lambda: ARRAY.to_set(lambda b, x: x),
        "reverse": lambda: ARRAY.reverse(),
        "compiled": lambda: SIZE(ARRAY),
    }[method]
    run()  # traced and compiled, so that what is refused is the call
    refuse()
    with pytest.raises((EastError, MemoryError), match="out of memory"):
        run()
    run()


def test_a_writer_takes_no_short_batch(refuse: Callable[[], None], tmp_path: Path) -> None:
    """The streaming writers refuse a batch that crossed short, and write
    nothing of it."""
    for writer in (
        _Beast2ElementWriterCore(INTS, "deflate"),
        _Beast2ManifestWriterCore(INTS, tmp_path / "out", "deflate"),
    ):
        refuse()
        with pytest.raises(MemoryError, match="out of memory"):
            writer.add_all([1, 2, 3])
        writer.add_all([1, 2, 3])
        writer.finish()
