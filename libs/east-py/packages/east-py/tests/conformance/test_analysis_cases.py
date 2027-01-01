#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The two analyses say the same of a program (#2177).

``east/test/analysis_cases.spec.ts`` writes the programs, the host each is
analysed against and the words TypeScript's refusal begins with. Here
``analyze_ir`` is held to the same words. No program is run.

The cases are read from ``$EAST_TEST_IR_DIR/analysis``, which the root
``paths.mk`` sets when the run goes through make; ``make test-export`` in
libs/east writes them beside the compliance IR. Without them the tests skip,
the local default. CI sets ``EAST_CONFORMANCE_REQUIRED=1``, under which missing
cases are a collection error.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from east.ir.analyze import IRAnalysisError, analyze_ir
from east.serialization.beast2 import decode_beast2_with_header_for, read_beast2_type

_TEST_IR_DIR = os.environ.get("EAST_TEST_IR_DIR")
CASES_FILE = Path(_TEST_IR_DIR) / "analysis" / "cases.beast2" if _TEST_IR_DIR else None
CASES_WHERE = str(CASES_FILE) if CASES_FILE else "EAST_TEST_IR_DIR, which is unset (run it through make)"
REQUIRED = os.environ.get("EAST_CONFORMANCE_REQUIRED") == "1"

if REQUIRED and not (CASES_FILE and CASES_FILE.exists()):
    raise RuntimeError(
        f"EAST_CONFORMANCE_REQUIRED=1 but no analysis cases in {CASES_WHERE} "
        "(`make test-export` in libs/east)")


def _cases() -> list:
    if CASES_FILE is None or not CASES_FILE.exists():
        return []
    data = CASES_FILE.read_bytes()
    return list(decode_beast2_with_header_for(read_beast2_type(data))(data))


CASES = _cases()


@pytest.mark.skipif(not CASES, reason=f"no analysis cases in {CASES_WHERE}")
@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_the_analysis_says_what_typescripts_does(case):
    platform = [{"name": p["name"], "inputs": list(p["inputs"]), "output": p["output"],
                 "type": "async" if p["waits"] else "sync"} for p in case["platform"]]
    if case["refused"].type == "none":
        analyze_ir(case["ir"], platform)
        return
    with pytest.raises(IRAnalysisError) as refusal:
        analyze_ir(case["ir"], platform)
    words = case["refused"].value
    assert str(refusal.value)[:len(words)] == words
