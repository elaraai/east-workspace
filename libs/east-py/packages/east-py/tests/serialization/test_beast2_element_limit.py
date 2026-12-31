#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""How long an element that python writes may be: 64 MiB, as on every runtime (#2142).

East-c's writer and sorter ask it (``tests/test_beast2_element_limit.c``), and
python writes through them, so what is asserted here is that no way into them
from python goes round the asking, and that the refusal crosses back into
python by its key."""

import re

import pytest

from east import BlobType, DictType, East, EastDict, StringType
from east.serialization.beast2 import (
    Beast2ElementWriter,
    Beast2ManifestWriter,
    Beast2RunSorter,
    decode_beast2_with_header_for,
    encode_beast2_paged_for,
    load_beast2_manifest,
    write_beast2_file,
)

LIMIT = 64 * 1024 * 1024
DICT_SB = DictType(StringType, BlobType)
#: Beside its bytes, the pair at "k" holds the key's length and text, and the
#: Blob's length, in four bytes.
LONGEST = bytes(LIMIT - 6)
TOO_LONG = bytes(LIMIT - 5)
REFUSAL = re.escape(f'beast2: the element at key "k" holds {LIMIT + 1} bytes, more than the {LIMIT} one may')


class _Sink:
    """What a writer or a run writes, kept."""

    def __init__(self):
        self.chunks: list[bytes] = []

    def write(self, data) -> None:
        self.chunks.append(bytes(data))

    def close(self) -> None:
        pass


@pytest.mark.parametrize("kind", ["writer", "sorter", "manifest"])
def test_one_of_the_limit_is_written_and_one_a_byte_longer_refused(kind, tmp_path) -> None:
    sink, path = _Sink(), tmp_path / "rows.beast2"
    if kind == "writer":
        writer = Beast2ElementWriter(DICT_SB, sink)
        finish = writer.close
    elif kind == "sorter":
        writer = Beast2RunSorter(DICT_SB, lambda _run: sink)
        finish = writer.finish
    else:
        writer = Beast2ManifestWriter(DICT_SB, path)
        finish = writer.close
    writer.add(("a", b"1"))
    with pytest.raises(RuntimeError, match=REFUSAL):
        writer.add(("k", TOO_LONG))
    # It goes on as if it had not been given it.
    writer.add(("k", LONGEST))
    finish()
    value = load_beast2_manifest(path) if kind == "manifest" \
        else decode_beast2_with_header_for(DICT_SB)(b"".join(sink.chunks))
    assert [(key, len(blob)) for key, blob in value.items()] == [("a", 1), ("k", len(LONGEST))]


def test_a_whole_value_that_holds_a_longer_one_is_refused(tmp_path) -> None:
    value = EastDict(StringType, BlobType, {"a": b"1", "k": TOO_LONG})
    with pytest.raises(RuntimeError, match=REFUSAL):
        encode_beast2_paged_for(DICT_SB)(value)
    with pytest.raises(RuntimeError, match=REFUSAL):
        write_beast2_file(tmp_path / "rows.beast2", DICT_SB, value)


def test_values_a_merge_makes_too_long_together_are_refused_as_their_run_is_written() -> None:
    # Two that a run holds together, and that fold into half as much again.
    longer = East.function([StringType, StringType, StringType], StringType,
                           lambda _b, _key, acc, value: acc + value + value)
    sorter = Beast2RunSorter(DictType(StringType, StringType), lambda _run: _Sink(), merge=longer)
    part = "x" * (3 * LIMIT // 8)
    sorter.add(("k", part))
    sorter.add(("k", part))
    with pytest.raises(RuntimeError, match='the element at key "k" holds'):
        sorter.finish()
