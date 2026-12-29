#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""A patch unit's memory on east-py does not grow with the collection it
patches, nor with how many operations it applies — the bound east-c's
``test_unit_patch_memory`` holds its own runner to, held here of the whole
``exec`` process: the unit runs in east-c, and nothing of it is to come up into
python.

Each case stages a collection and a patch's operations as manifest directories,
a row at a time, executes the unit with ``exec``, and holds the result's
manifest to the rows it must name. Then the peak the unit's result reports, the
process's own, is held to the smallest case's plus a fixed allowance. A runner
that held the million rows, or the rows of a megabyte, passes the allowance
several times over.

With ``EAST_SCALE_TESTS`` set (anything but 0), the collection also goes to ten
million rows and the operations to a million.
"""

from __future__ import annotations

import os
import random
import string
import subprocess
import sys
from pathlib import Path

import pytest
from east import DictType, IntegerType, StringType, StructType
from east.serialization.beast2 import (
    Beast2ManifestWriter,
    decode_beast2_with_header_for,
    encode_beast2_v5_for,
    read_beast2_manifest,
    read_beast2_type,
)
from east.types.coercion import coerce_to
from east.types.construct import none, variant
from east.types.types import PatchType

FIXTURES = Path(__file__).parent / "fixtures"
MIB = 1024 * 1024
WIDE = MIB
"""A wide row's width, in characters."""

ALLOWANCE_MIB = 48
"""What a case may add to the smallest case's peak: the largest collection's
manifest and a few rows of the widest. Measured on Linux x64, the narrow rows
add 3 MiB and the wide ones 15; a runner holding the million rows would add
375, and one holding the 192 wide rows 193."""

ROW = StructType([("note", StringType), ("qty", IntegerType)])
TABLE = DictType(StringType, ROW)
# The operations of a Dict's patch: the `patch` case of its patch type.
OPS = next(case["type"] for case in PatchType(TABLE).value if case["name"] == "patch")

SCALE = os.environ.get("EAST_SCALE_TESTS", "0") not in ("", "0")

# What the rows' notes are cut from, so that a wide row is no run of one
# character and no two rows hold the same text.
_LETTERS = "".join(random.Random(1990).choices(string.ascii_lowercase, k=2 * WIDE))


def _key(j: int) -> str:
    """Row ``j``'s key. A row of the collection has an even number, so an odd
    one is a key the collection lacks."""
    return f"k{j:010d}"


def _row(j: int, width: int) -> dict:
    head = f"row {j} "
    at = j * 4099 % WIDE
    return {"note": head + _LETTERS[at:at + width - len(head)], "qty": j}


def _stage_table(path: Path, rows: int, width: int) -> None:
    with Beast2ManifestWriter(TABLE, path) as writer:
        for i in range(rows):
            writer.add((_key(2 * i), _row(2 * i, width)))


def _stage_ops(path: Path, rows: int, count: int, width: int) -> tuple[int, int]:
    """Stages ``count`` operations spread evenly over the collection's rows: in
    turn, a row deleted and a row inserted after the next. Returns how many of
    each."""
    step = rows // count
    inserted = 0
    with Beast2ManifestWriter(OPS, path) as writer:
        for i in range(count):
            insert = i % 2
            j = 2 * i * step + insert
            writer.add((_key(j), variant("insert" if insert else "delete", _row(j, width))))
            inserted += insert
    return count - inserted, inserted


def _rows(path: Path) -> int:
    """The rows a manifest names."""
    return sum(entry["count"] for entry in read_beast2_manifest(path)["entries"])


def _patch_peak(root: Path, base: str, rows: int, count: int, width: int) -> int:
    """Executes a unit patching the collection ``<base>.beast2`` with ``count``
    operations, holds the rows its result names, and returns its peak, in
    bytes."""
    name = f"{base}-{count}"
    deleted, inserted = _stage_ops(root / f"{name}-ops.beast2", rows, count, width)
    # The unit's type as the runners' TypeScript-written fixtures carry it.
    unit_type = read_beast2_type((FIXTURES / "platform_call_unit.beast2").read_bytes())
    job = {"base": f"{base}.beast2", "ops": variant("file", f"{name}-ops.beast2"), "fold": none,
           "output": f"{name}-out.beast2"}
    unit = root / f"{name}-unit.beast2"
    unit.write_bytes(encode_beast2_v5_for(unit_type)(coerce_to({
        "work": variant("patch", {"jobs": [job]}),
        "platforms": [],
        "threads": 1,
        "fetch": False,
        "result": f"{name}-result.beast2",
    }, unit_type)))
    proc = subprocess.run(
        [sys.executable, "-m", "east_py_cli", "exec", str(unit)], capture_output=True, encoding="utf-8")
    assert proc.returncode == 0, proc.stderr
    assert _rows(root / f"{name}-out.beast2") == rows - deleted + inserted
    data = (root / f"{name}-result.beast2").read_bytes()
    return decode_beast2_with_header_for(read_beast2_type(data))(data)["peakBytes"]


def test_a_patch_units_memory_grows_with_neither_its_collection_nor_its_operations(tmp_path):
    first = None
    # A collection a line, and the operations each is patched with in turn: the
    # collection grows, then the operations do over the same million rows.
    for rows, counts in [
        (1_000, [64]),
        (100_000, [64]),
        (1_000_000, [64, 10_000, 100_000, *([1_000_000] if SCALE else [])]),
        *([(10_000_000, [64])] if SCALE else []),
    ]:
        base = f"table-{rows}"
        _stage_table(tmp_path / f"{base}.beast2", rows, 48)
        for count in counts:
            peak = _patch_peak(tmp_path, base, rows, count, 48)
            first = peak if first is None else first
            assert peak - first <= ALLOWANCE_MIB * MIB, (
                f"{count} operations over {rows} rows: a peak of {peak / MIB:.0f} MiB, "
                f"where the first case's is {first / MIB:.0f}")


@pytest.mark.skipif(sys.platform == "darwin", reason="macOS's allocator keeps the wide rows' blocks once they "
                    "are freed, and has no setting against it (east-c's test_unit_patch_memory.c)")
def test_a_patch_units_memory_holds_no_more_than_a_few_of_its_widest_rows(tmp_path):
    _stage_table(tmp_path / "narrow.beast2", 1_000, 48)
    first = _patch_peak(tmp_path, "narrow", 1_000, 64, 48)
    for rows, count in [(48, 8), (192, 128)]:
        base = f"wide-{rows}"
        _stage_table(tmp_path / f"{base}.beast2", rows, WIDE)
        peak = _patch_peak(tmp_path, base, rows, count, WIDE)
        assert peak - first <= ALLOWANCE_MIB * MIB, (
            f"{count} operations over {rows} rows of a megabyte: a peak of {peak / MIB:.0f} MiB, "
            f"where the first case's is {first / MIB:.0f}")
