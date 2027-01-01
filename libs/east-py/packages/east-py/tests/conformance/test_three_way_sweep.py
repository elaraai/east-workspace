#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The three-way sweep (#628): IR₁ → python → IR₂ → TypeScript → IR₃.

For every program of the exported TypeScript compliance corpus and every
exported ``*.examples.ts`` example (the same inputs as
``test_ts_py_roundtrip``):

    IR₁ (TS)  → east.codegen.to_python_source → East.function → IR₂
    IR₂       → east-node transpile (East.toSource) → East.function → IR₃

and IR₁ ≡ IR₂ ≡ IR₃ under ``east-c ir normalize`` (``diff_ir``) — the
epic's acceptance criterion: the two printers and the two builders agree
on one IR, so a program authored in either language crosses to the other
and back without loss. Every runnable example's IR₃ also executes on
east-c (through the python bridge) and must compute its declared
``returns``; the TypeScript codegen spec executes the same rebuilt
programs on east-node, and ``test_ts_py_roundtrip`` executes IR₂ here.

Every IR₂ then runs on Node and on east-c, which have to give the same
(#2177): python marks and names a program's variables as TypeScript does
not, and a runner that read such a mark gave another answer than the other.
A compliance suite has to pass and fail the same tests on both, and an
example to give the same bytes. ``node_run_programs.mjs`` runs them all on
Node, over the East of the same CLI.

The TypeScript leg runs once for the whole sweep: every IR₂ is written to
a directory (as IR JSON, the form ``east-node`` reads) and one ``east-node
transpile <dir> -o <ts> --rebuild <ir3>`` prints and rebuilds them all,
each IR₃ coming back as a beast2 IR bundle. The CLI is ``EAST_NODE_CLI``,
which the root ``paths.mk`` sets to this checkout's ``bin/east-node.mjs`` —
never ``PATH``'s ``east-node``, a global link to one checkout's CLI that
would run another checkout's east. Without it the sweep SKIPS — the local
default outside make. CI sets ``EAST_SWEEP_REQUIRED=1``, under which a
missing CLI is a collection error. ``EAST_CONFORMANCE_SAVE=<dir>`` keeps
every printed TypeScript module under ``<dir>/ts``.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
from east.runtime._compiler_eastc import diff_ir

from east.runtime.compiler import compile_from_value
from east.serialization.beast2 import decode_beast2_with_header_for, encode_beast2_v5_for
from east.serialization.json import decode_json_for, encode_json_for
from east.types.type_of_type import EastTypeType, IRType
from tests.conformance.test_ts_py_roundtrip import (
    CORPUS,
    CORPUS_WHERE,
    EXAMPLES,
    EXAMPLES_WHERE,
    SAVE_DIR,
    _compliance_report,
    _load,
    _rebuild,
    corpus_name,
)

EAST_NODE = os.environ.get("EAST_NODE_CLI")
REQUIRED = os.environ.get("EAST_SWEEP_REQUIRED") == "1"

if REQUIRED and not EAST_NODE:
    raise RuntimeError(
        "EAST_SWEEP_REQUIRED=1 but EAST_NODE_CLI is unset: run it through make, which sets it to "
        "this checkout's libs/east-node/packages/east-node-cli/bin/east-node.mjs (built)")

PROGRAMS: list[tuple[str, str]] = (
    [(f"corpus/{corpus_name(p)}", p) for p in CORPUS]
    + [(f"examples/{os.path.basename(os.path.dirname(p))}/{os.path.basename(p)[:-5]}", p) for p in EXAMPLES])


def _east_node(*args: str) -> list[str]:
    """The ``east-node`` command line: ``node <bin.mjs>`` or the installed binary."""
    assert EAST_NODE is not None
    if EAST_NODE.endswith((".mjs", ".js")):
        return ["node", EAST_NODE, *args]
    return [EAST_NODE, *args]


def _stem(label: str) -> str:
    return label.replace("/", "__")


def _decode(raw: dict, field: str, east_type):
    """A field of an exported example, decoded at its East type."""
    return decode_json_for(east_type)(json.dumps(raw[field]))


def _inputs(raw: dict) -> list:
    """An exported example's inputs."""
    types = [decode_json_for(EastTypeType)(json.dumps(t)) for t in raw["input_types"]]
    return [decode_json_for(t)(json.dumps(v)) for t, v in zip(types, raw["inputs"], strict=True)]


@pytest.fixture(scope="session")
def sweep(tmp_path_factory):
    """Every program's (record, IR₁, IR₂) plus the directories of IR₂ and of the TypeScript leg."""
    root = tmp_path_factory.mktemp("three-way")
    ir2_dir, ts_dir, ir3_dir = root / "ir2", root / "ts", root / "ir3"
    ir2_dir.mkdir()
    encode = encode_json_for(IRType)
    programs: dict[str, tuple[dict, object, object]] = {}
    for label, path in PROGRAMS:
        raw, ir1 = _load(path)
        built, _source = _rebuild(ir1, label)
        ir2 = built._east_ir
        encoded = encode(ir2)
        (ir2_dir / f"{_stem(label)}.json").write_bytes(
            encoded if isinstance(encoded, bytes) else encoded.encode("utf-8"))
        programs[label] = (raw, ir1, ir2)
    result = subprocess.run(
        _east_node("transpile", str(ir2_dir), "-o", str(ts_dir), "--rebuild", str(ir3_dir)),
        capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, f"east-node transpile failed:\n{result.stdout}\n{result.stderr}"
    if SAVE_DIR:
        shutil.copytree(ts_dir, Path(SAVE_DIR) / "ts", dirs_exist_ok=True)
    return programs, ir2_dir, ts_dir, ir3_dir


@pytest.fixture(scope="session")
def on_node(sweep, tmp_path_factory):
    """What every program's IR₂ gives on Node, by its label, as node_run_programs.mjs says it."""
    _programs, ir2_dir, _ts_dir, _ir3_dir = sweep
    root = tmp_path_factory.mktemp("on-node")
    listed = {label: {"ir": str(ir2_dir / f"{_stem(label)}.json"), **({"example": path} if label.startswith("examples/") else {})}
              for label, path in PROGRAMS}
    (root / "programs.json").write_text(json.dumps(listed), encoding="utf-8")
    result = subprocess.run(
        ["node", str(Path(__file__).with_name("node_run_programs.mjs")), EAST_NODE, str(root / "programs.json"), str(root / "results.json")],
        capture_output=True, text=True, encoding="utf-8")
    assert result.returncode == 0, f"the programs did not run on Node:\n{result.stdout}\n{result.stderr}"
    return json.loads((root / "results.json").read_text(encoding="utf-8"))


@pytest.mark.skipif(not EAST_NODE, reason="EAST_NODE_CLI is unset: run it through make")
@pytest.mark.skipif(not PROGRAMS, reason=f"nothing exported: no IR corpus in {CORPUS_WHERE}, no examples in {EXAMPLES_WHERE}")
@pytest.mark.parametrize("label", [label for label, _ in PROGRAMS])
def test_three_way(label, sweep):
    programs, _ir2_dir, ts_dir, ir3_dir = sweep
    raw, ir1, ir2 = programs[label]
    stem = _stem(label)
    source = (ts_dir / f"{stem}.ts").read_text(encoding="utf-8")
    assert "East.function(" in source or "East.asyncFunction(" in source, f"{label}: no builder in the printed module"

    ir3 = decode_beast2_with_header_for(IRType)((ir3_dir / f"{stem}.beast2").read_bytes())
    diff = diff_ir(ir1, ir3)
    assert diff is None, f"{label}: IR₁ (TypeScript) ≠ IR₃ (python → TypeScript) at {diff}"
    diff = diff_ir(ir2, ir3)
    assert diff is None, f"{label}: IR₂ (python) ≠ IR₃ (python → TypeScript) at {diff}"

    if not label.startswith("examples/"):
        return
    if raw.get("async") or raw.get("returns") is None or any(v is None for v in raw["inputs"]):
        return  # no plain-value inputs/expected answer to run against
    if _uses_platform(ir3):
        return  # needs platform implementations
    from east.utils.ordering import equal_for

    output_type = _decode(raw, "output_type", EastTypeType)
    expected = _decode(raw, "returns", output_type)
    got = compile_from_value(ir3, [])(*_inputs(raw))
    assert equal_for(output_type)(got, expected), f"{label}: IR₃ computed {got!r}, the example declares {expected!r}"


@pytest.mark.skipif(not EAST_NODE, reason="EAST_NODE_CLI is unset: run it through make")
@pytest.mark.skipif(not PROGRAMS, reason=f"nothing exported: no IR corpus in {CORPUS_WHERE}, no examples in {EXAMPLES_WHERE}")
@pytest.mark.parametrize("label", [label for label, _ in PROGRAMS])
def test_node_gives_what_east_c_gives(label, sweep, on_node, tmp_path):
    programs, *_dirs = sweep
    raw, _ir1, ir2 = programs[label]
    node = on_node[label]
    if label.startswith("examples/"):
        if any(v is None for v in raw["inputs"]):
            pytest.skip("not run: an input of the example is no plain value")
        if _uses_platform(ir2):
            pytest.skip("not run: the example calls a platform function")
        waits = ir2.type == "AsyncFunction"
        got = compile_from_value(ir2, [], is_async=waits)(*_inputs(raw))
        if waits:
            got = asyncio.run(got)
        assert node == {"answer": encode_beast2_v5_for(_decode(raw, "output_type", EastTypeType))(got).hex()}, (
            f"{label}: Node gave other bytes than east-c, which gave {got!r}")
        return
    (passed, failed), failing = _compliance_report(ir2, tmp_path / "suite.json")
    assert "error" not in node, f"{label}: Node stopped with {node['error']}"
    assert set(node["failing"]) == failing, (
        f"{label}: fails on Node alone {sorted(set(node['failing']) - failing)}, on east-c alone {sorted(failing - set(node['failing']))}")
    assert (node["passed"], node["failed"]) == (passed, failed)


def _uses_platform(ir) -> bool:
    """Whether an IR value holds a Platform node (needs implementations to run)."""
    encoded = encode_json_for(IRType)(ir)
    text = encoded.decode("utf-8") if isinstance(encoded, bytes) else encoded
    return '"Platform"' in text
