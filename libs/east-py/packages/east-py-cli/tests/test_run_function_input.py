#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``run`` with a function in its only input, which nothing is read before.

``exec`` is held by the runner protocol corpus (test_exec_corpus.py), whose
units give a program functions in each kind of value.
"""

import subprocess
import sys

import pytest
from east import East, FunctionType, IntegerType, StructType
from east.serialization.beast2 import encode_beast2_with_header_for
from east.types.type_of_type import IRType

FT = FunctionType([IntegerType], IntegerType)
Row = StructType([("f", FT)])
ADD = East.function([IntegerType], IntegerType, lambda _b, x: x + 40)


@pytest.mark.parametrize("held, value, program", [
    (FT, ADD, East.function([FT], IntegerType, lambda _b, f: f(1))),
    (Row, {"f": ADD}, East.function([Row], IntegerType, lambda _b, row: row.f(1))),
], ids=["itself", "in a struct"])
def test_run_calls_a_function_from_its_only_input(tmp_path, held, value, program):
    (tmp_path / "input.beast2").write_bytes(encode_beast2_with_header_for(held)(value))
    (tmp_path / "program.beast2").write_bytes(encode_beast2_with_header_for(IRType)(program._east_ir))
    proc = subprocess.run(
        [sys.executable, "-m", "east_py_cli", "run", str(tmp_path / "program.beast2"),
         "-i", str(tmp_path / "input.beast2")],
        capture_output=True, encoding="utf-8",
    )
    assert proc.returncode == 0, proc.stderr
    assert proc.stdout.strip() == "41"
