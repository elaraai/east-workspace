#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The IR → python → IR round trip (#627).

For every program of the exported TypeScript compliance corpus
(``EAST_TEST_IR_DIR``, ``make test-export`` in libs/east) and every
exported ``*.examples.ts`` example (``EAST_EXAMPLES_IR_DIR``, ``make
export-examples`` in libs/east) — the root ``paths.mk`` sets both to this
checkout's ``tmp/`` when the run goes through make:

    IR₁ → east.codegen.to_python_source → python module → East.function → IR₂

and IR₂ must equal IR₁ under ``east-c ir normalize`` (loc_ids stripped,
names canonical, captures recomputed, recursive ids renumbered) — the one
equality contract, implemented once in east-c and reached here through the
bridge. Execution is checked too: an example's rebuilt function computes
its declared ``returns``; a corpus program's rebuilt IR passes the same
compliance run as the original.

Set ``EAST_CONFORMANCE_SAVE=<dir>`` to keep every printed module.

Structural equality under the normalizer already IS identical execution
(the same nodes, types and builtins, resolved by the same names); the corpus
programs' compliance-run comparison — two compliance runs per program, under
a second each — is the belt to that brace, and always on. The suite takes
about a minute over the corpus and the examples. (It took twelve until
#636: not the compliance runs but the type converter, re-minting and
re-interning every recursive type at every crossing.)

Without an exported IR directory, or its variable, a leg SKIPS — the local
default. CI sets ``EAST_CONFORMANCE_REQUIRED=1``, under which a missing
directory is a collection ERROR: the round trip is a required gate there,
and a leg that quietly skipped because the temp dir did not match the
default path was how it went unrun for a while.
"""

from __future__ import annotations

import contextlib
import glob
import io
import json
import os
from pathlib import Path

import pytest
from east.runtime._compiler_eastc import diff_ir

from east.codegen import Providers, to_python_source
from east.serialization.json import decode_json_for, encode_json_for
from east.types.type_of_type import IRType
from tests.test_compliance import SUITE_SUBDIRECTORIES, get_test_ir_files, suite_name

CORPUS_DIR = os.environ.get("EAST_TEST_IR_DIR")
EXAMPLES_DIR = os.environ.get("EAST_EXAMPLES_IR_DIR")
SAVE_DIR = os.environ.get("EAST_CONFORMANCE_SAVE")
REQUIRED = os.environ.get("EAST_CONFORMANCE_REQUIRED") == "1"

# The corpus's suites, the query suites' directories (#924, #987) included, each named by its path under the corpus.
CORPUS = [str(f) for f in get_test_ir_files(Path(CORPUS_DIR), SUITE_SUBDIRECTORIES)] if CORPUS_DIR else []
EXAMPLES = sorted(glob.glob(os.path.join(EXAMPLES_DIR, "*", "*.json"))) if EXAMPLES_DIR else []
CORPUS_WHERE = CORPUS_DIR or "EAST_TEST_IR_DIR, which is unset (run it through make)"
EXAMPLES_WHERE = EXAMPLES_DIR or "EAST_EXAMPLES_IR_DIR, which is unset (run it through make)"


def corpus_name(path: str) -> str:
    """A corpus suite's name: its path under the corpus, without ``.json``."""
    return suite_name(Path(path), Path(CORPUS_DIR))

if REQUIRED and not CORPUS:
    raise RuntimeError(
        f"EAST_CONFORMANCE_REQUIRED=1 but no exported IR corpus in {CORPUS_WHERE} "
        "(`make test-export` in libs/east)")
if REQUIRED and not EXAMPLES:
    raise RuntimeError(
        f"EAST_CONFORMANCE_REQUIRED=1 but no exported examples in {EXAMPLES_WHERE} "
        "(`make export-examples` in libs/east)")


def _rebuild(ir, label: str, providers: Providers | None = None):
    """Print ``ir`` as python, build the module, return the rebuilt IR."""
    source = to_python_source(ir, name="main", providers=providers)
    if SAVE_DIR:
        out = Path(SAVE_DIR) / f"{label}.py"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(source, encoding="utf-8")
    namespace: dict = {}
    exec(compile(source, f"<{label}>", "exec"), namespace)
    return namespace["main"], source


def _load(path: str):
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    return raw, decode_json_for(IRType)(json.dumps(raw["ir"]))


# ── the compliance corpus ────────────────────────────────────────────────────


@pytest.mark.skipif(not CORPUS, reason=f"no exported IR corpus in {CORPUS_WHERE}")
@pytest.mark.parametrize("path", CORPUS, ids=[corpus_name(f) for f in CORPUS])
def test_corpus_program_round_trips(path, tmp_path):
    _raw, ir = _load(path)
    built, _source = _rebuild(ir, "corpus/" + corpus_name(path))
    rebuilt = built._east_ir
    diff = diff_ir(ir, rebuilt)
    assert diff is None, f"{corpus_name(path)}: rebuilt IR differs at {diff}"

    # Identical execution: the two programs' compliance runs agree test by
    # test. Both run in their NORMALIZED form (loc_ids 0, no source map): a
    # handful of corpus tests compare a function's beast2 bytes against a
    # TypeScript fixture that embeds the ORIGINAL loc_ids, which no rebuilt
    # program — python's or any other runtime's — can reproduce; normalizing
    # both sides makes those tests fail identically, and every other test
    # must pass identically.
    from east.runtime._compiler_eastc import normalize_ir


    expected = _compliance_report(normalize_ir(ir), tmp_path / ("original_" + os.path.basename(path)))
    got = _compliance_report(rebuilt, tmp_path / ("rebuilt_" + os.path.basename(path)))
    assert got == expected, (
        f"compliance runs differ — original {expected[0]}, rebuilt {got[0]}; "
        f"failing tests original {sorted(expected[1] - got[1])}, rebuilt {sorted(got[1] - expected[1])}")


def _compliance_report(ir, path: Path):
    """``((passed, failed), {failing test names})`` of a program's compliance run."""
    import re

    from tests.test_compliance import run_one

    encoded = encode_json_for(IRType)(ir)
    if isinstance(encoded, bytes):
        encoded = encoded.decode("utf-8")
    path.write_text(json.dumps({"ir": json.loads(encoded), "source_map": {"stacks": []}}),
                    encoding="utf-8")
    out = io.StringIO()
    counts = run_one(path, out)
    # a test's line is indented, and its suite's own line, marked as failed with it, is not
    failing = set(re.findall(r"^ +\[x\]\s+(.+?)\s*\([\d.]+ms\)$", out.getvalue(), re.M))
    return counts, failing


# ── every exported example ───────────────────────────────────────────────────


@pytest.mark.skipif(not EXAMPLES, reason=f"no exported examples in {EXAMPLES_WHERE}")
@pytest.mark.parametrize(
    "path", EXAMPLES,
    ids=[f"{os.path.basename(os.path.dirname(f))}/{os.path.basename(f)[:-5]}" for f in EXAMPLES])
def test_example_round_trips_and_runs(path):
    raw, ir = _load(path)
    label = f"examples/{raw['suite']}/{raw['name']}"
    built, _source = _rebuild(ir, label)
    diff = diff_ir(ir, built._east_ir)
    assert diff is None, f"{label}: rebuilt IR differs at {diff}"

    if raw.get("async") or raw.get("returns") is None or any(v is None for v in raw["inputs"]):
        return  # no plain-value inputs/expected answer to run against
    if getattr(built, "_east_platforms", ()):
        return  # needs platform implementations
    from east.serialization.json import decode_json_for as dec
    from east.types.type_of_type import EastTypeType

    input_types = [dec(EastTypeType)(json.dumps(t)) for t in raw["input_types"]]
    output_type = dec(EastTypeType)(json.dumps(raw["output_type"]))
    inputs = [dec(t)(json.dumps(v)) for t, v in zip(input_types, raw["inputs"], strict=True)]
    expected = dec(output_type)(json.dumps(raw["returns"]))
    got = built(*inputs)
    from east.utils.ordering import equal_for

    assert equal_for(output_type)(got, expected), f"{label}: computed {got!r}, example declares {expected!r}"


# ── every exported example, printed through the stock providers ─────────────
#
# The plugin index renders every example this way (#667): a platform call
# the stock packages implement prints as the package's own function and a
# type they name prints by its name. The rebuild goes through the dual-mode
# decorator, so the contract is the same one — and pinned here for the
# examples that actually import a provider.


def _stock_providers() -> Providers:
    providers = Providers()
    for package in ("east_py_std", "east_py_io", "east_py_datascience"):
        # an optional dependency this environment lacks leaves that package out
        with contextlib.suppress(Exception):
            providers.add_module(package)
    return providers


# The plugins' example index, the one committed artifact (libs/east-plugin/index.json, #1309).
INDEX_PATH = Path(__file__).resolve().parents[5] / "east-plugin" / "index.json"


def _index_programs() -> list[tuple[str, str]]:
    """``(id, ir json)`` of every program entry of the plugins' example index —
    the corpus the index renders through the providers (east-node-std,
    east-node-io and east-py-datascience examples included, which the
    exported examples directory does not hold). Empty outside the monorepo."""
    if not INDEX_PATH.exists():
        return []
    with open(INDEX_PATH, encoding="utf-8") as f:
        entries = json.load(f)["entries"]
    return [(e["id"], e["ir"]) for e in entries if e.get("ir")]


INDEX_PROGRAMS = _index_programs()
STOCK_PROVIDERS = _stock_providers() if INDEX_PROGRAMS or EXAMPLES else None

if REQUIRED and not INDEX_PROGRAMS:
    raise RuntimeError(
        f"EAST_CONFORMANCE_REQUIRED=1 but no program entry in the plugins' example index {INDEX_PATH} "
        "(`make -C libs/east-plugin index`)")


@pytest.mark.skipif(not INDEX_PROGRAMS, reason=f"no plugins' example index at {INDEX_PATH}")
@pytest.mark.parametrize("entry", INDEX_PROGRAMS, ids=[e[0] for e in INDEX_PROGRAMS])
def test_index_example_round_trips_through_the_stock_providers(entry):
    label, encoded = entry
    ir = decode_json_for(IRType)(encoded)
    built, source = _rebuild(ir, "providers/" + label.replace(":", "/"), STOCK_PROVIDERS)
    if "from east_py_" not in source:
        pytest.skip("no stock platform call or named type in this example")
    diff = diff_ir(ir, built._east_ir)
    assert diff is None, f"{label}: rebuilt IR differs at {diff}"
