#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``east-py exec``, held to the runner protocol's conformance corpus
(``east/test/runner_corpus.spec.ts``).

Each case is a directory — ``unit.beast2``, or ``unit.east-py.beast2`` where its
programs call platform functions, beside the files it names, under relative
paths — and a ``case.beast2`` naming what executing it must come to:
the outcome, every file the unit writes besides its result, byte for byte,
paths it must not write, and for each step it begins the patch jobs that had
nothing to apply. Every case is copied and executed with ``exec``,
its inputs read as the unit's ``decode`` says, and held to TypeScript's
outputs, steps and outcome — as east-node's and east-c's runners are. A unit that
does not end ``ok`` is also held to the report ``exec`` prints of it: a
failure's after ``Error: ``, a patch's conflict's after
``Conflict: job <n>: ``, a delta's refusal's after ``Refused: <case>: ``, and a
line for each source location.

Then a patch unit's host, which the corpus cannot play: a unit whose host
places segments as they are asked for asks for every segment its ops land in
before it waits for any, and fails in its host's words when the host says it
cannot place one, the others placed or not.

The corpus is read from ``$EAST_TEST_IR_DIR/runner_corpus``, which the root
``paths.mk`` sets when the run goes through make; ``make test-export`` in
libs/east writes it beside the compliance IR. Without it the tests skip — the
local default. CI sets ``EAST_CONFORMANCE_REQUIRED=1``, under which a
missing corpus is a collection error.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import pytest
from east.serialization.beast2 import decode_beast2_with_header_for, read_beast2_type
from east.utils.ordering import equal_for

_TEST_IR_DIR = os.environ.get("EAST_TEST_IR_DIR")
CORPUS_DIR = Path(_TEST_IR_DIR) / "runner_corpus" if _TEST_IR_DIR else None
CORPUS_WHERE = str(CORPUS_DIR) if CORPUS_DIR else "EAST_TEST_IR_DIR, which is unset (run it through make)"
REQUIRED = os.environ.get("EAST_CONFORMANCE_REQUIRED") == "1"
FIXTURES = Path(__file__).parent / "fixtures"

if REQUIRED and not (CORPUS_DIR and (CORPUS_DIR / "index.beast2").exists()):
    raise RuntimeError(
        f"EAST_CONFORMANCE_REQUIRED=1 but no runner corpus in {CORPUS_WHERE} "
        "(`make test-export` in libs/east)")


def _decode(path: Path):
    data = path.read_bytes()
    t = read_beast2_type(data)
    return t, decode_beast2_with_header_for(t)(data)


CASES = (list(_decode(CORPUS_DIR / "index.beast2")[1])
         if CORPUS_DIR and (CORPUS_DIR / "index.beast2").exists() else [])


def _report(outcome) -> str:
    """What ``exec`` writes to stderr for an outcome that is not ``ok``, in
    east-c's and east-node's words: the failure, the conflict, naming its
    job, or the refusal, naming its case, and a line for each source location."""
    said = outcome.value
    if outcome.type == "refused":
        return f"Refused: {said['case']}: {said['message']}\n"
    head = (f"Conflict: job {said['job']}: {said['message']}" if outcome.type == "conflict"
            else f"Error: {said['message']}")
    lines = [head, *(f"  at {at['filename']}:{at['line']}:{at['column']}" for at in said["locations"])]
    return "\n".join(lines) + "\n"


@pytest.mark.skipif(not CASES, reason=f"no runner corpus in {CORPUS_WHERE}")
@pytest.mark.parametrize("name", CASES)
def test_a_unit_comes_to_typescripts_outputs_and_outcome(name, tmp_path):
    assert CORPUS_DIR is not None
    case_type, case = _decode(CORPUS_DIR / name / "case.beast2")
    # A copy per case: a unit writes beside itself.
    unit_dir = tmp_path / name
    shutil.copytree(CORPUS_DIR / name, unit_dir)
    # A case whose programs call platform functions holds a unit for each
    # runner, and a program finds its case's files by the variable.
    own = unit_dir / "unit.east-py.beast2"
    proc = subprocess.run(
        [sys.executable, "-m", "east_py_cli", "exec", str(own if own.exists() else unit_dir / "unit.beast2")],
        capture_output=True, encoding="utf-8", env={**os.environ, "EAST_RUNNER_CASE": str(unit_dir)},
    )
    ok = case["outcome"].type == "ok"
    # A failure exits 1, and a patch's conflict or refusal 4.
    exits = {"ok": 0, "failed": 1, "conflict": 4, "refused": 4}
    assert proc.returncode == exits[case["outcome"].type], proc.stderr

    _, result = _decode(unit_dir / "result.beast2")
    outcome_type = next(f["type"] for f in case_type.value if f["name"] == "outcome")
    assert equal_for(outcome_type)(result["outcome"], case["outcome"]), \
        f"the outcome {result['outcome']!r}, expected {case['outcome']!r}"
    assert result["peakBytes"] > 0, "the peak is measured"
    assert [list(step["unchanged"]) for step in result["steps"]] == [list(jobs) for jobs in case["unchanged"]], \
        "the steps begun, and the jobs of each that had nothing to apply"
    for output in case["outputs"]:
        path = unit_dir / output["path"]
        assert path.exists(), f"{output['path']} is written"
        assert path.read_bytes() == bytes(output["bytes"]), output["path"]
    for path in case["absent"]:
        assert not (unit_dir / path).exists(), f"{path} is not written"
    if case["outcome"].type in ("conflict", "refused"):
        # A conflict is reported apart from a failure: its job, its message,
        # and where a fold raised it — and nothing else. So is a refusal: its
        # case, and what that says.
        assert proc.stderr == _report(case["outcome"])
    elif not ok:
        # A failure's report ends the unit's stderr: a program's own lines may
        # come before it.
        assert proc.stderr.endswith(_report(case["outcome"])), proc.stderr


# The corpus's patch unit whose host places segments: three ops, each landing
# in a segment of its own.
HOSTED_CASE = "patch-fetch"
HOSTED_OPS = 3
hosted = pytest.mark.skipif(
    HOSTED_CASE not in CASES or sys.platform == "win32",
    reason=f"no {HOSTED_CASE} in the runner corpus in {CORPUS_WHERE}, or on Windows, where east-c's "
           "gate does not play a host either")


def _run_hosted(unit_dir: Path, refusal: str | None, only: int | None = None) -> tuple[int | None, str, int, int]:
    """Runs the hosted case's unit under a host that answers its asks.

    Every segment the case stages is held back first. Then the unit is started
    and each ask (``<segment>.want``) is answered: the segment placed, by a
    rename, or — with ``refusal`` — ``<segment>.error`` written under another
    name and renamed, as a host writes one. With ``only``, one segment is
    refused, that one by name of those the ops land in, and every other is
    placed. Nothing is answered until the unit has asked for every segment its
    ops land in.

    Returns the exit status (None when the unit did not end), its stderr, how
    many segments it had asked for before the first was answered, and how many
    asks were answered.
    """
    segments = unit_dir / "base.beast2.segments"
    for file in list(segments.glob("*.beast2")):
        file.rename(file.with_name(file.name + ".held"))
    stderr_path = unit_dir.with_name(unit_dir.name + ".stderr.txt")
    together = answered = 0
    landed: list[Path] = []
    with stderr_path.open("w") as stderr:
        proc = subprocess.Popen(
            [sys.executable, "-m", "east_py_cli", "exec", str(unit_dir / "unit.beast2")],
            stdout=subprocess.DEVNULL, stderr=stderr)
        deadline = time.monotonic() + 120
        while proc.poll() is None and time.monotonic() < deadline:
            wants = sorted(segments.glob("*.want"))
            if answered > 0 or len(wants) >= HOSTED_OPS:
                if answered == 0:
                    together = len(wants)
                    landed = wants
                for want in wants:
                    segment = want.with_name(want.name[:-len(".want")])
                    held = segment.with_name(segment.name + ".held")
                    if not held.exists():
                        continue
                    if refusal is None or (only is not None and want != landed[only]):
                        held.rename(segment)
                    else:
                        partial = segment.with_name(segment.name + ".error.partial")
                        partial.write_text(refusal)
                        partial.rename(segment.with_name(segment.name + ".error"))
                        held.unlink()
                    answered += 1
            time.sleep(0.01)
        if proc.poll() is None:
            proc.kill()
            proc.wait()
            return None, stderr_path.read_text(), together, answered
    return proc.returncode, stderr_path.read_text(), together, answered


@hosted
def test_a_patch_unit_asks_its_host_for_the_segments_its_ops_land_in_together(tmp_path):
    assert CORPUS_DIR is not None
    _, case = _decode(CORPUS_DIR / HOSTED_CASE / "case.beast2")
    unit_dir = tmp_path / HOSTED_CASE
    shutil.copytree(CORPUS_DIR / HOSTED_CASE, unit_dir)
    status, stderr, together, answered = _run_hosted(unit_dir, None)
    assert status == 0, f"exit {status} after {answered} asks were answered\n{stderr}"
    # A unit that asked for one segment and waited for it would never be
    # answered: its host places the segments a job's ops land in together.
    assert together == HOSTED_OPS, "the segments its ops land in are asked for, and no other, before any is placed"
    for output in case["outputs"]:
        assert (unit_dir / output["path"]).read_bytes() == bytes(output["bytes"]), output["path"]


@hosted
def test_a_patch_unit_fails_in_its_hosts_words_when_a_segment_cannot_be_placed(tmp_path):
    assert CORPUS_DIR is not None
    unit_dir = tmp_path / HOSTED_CASE
    shutil.copytree(CORPUS_DIR / HOSTED_CASE, unit_dir)
    status, stderr, _together, _answered = _run_hosted(unit_dir, "the store is closed")
    assert status == 1, stderr
    _, result = _decode(unit_dir / "result.beast2")
    outcome = result["outcome"]
    assert outcome.type == "failed", f"the outcome {outcome!r}"
    message = outcome.value["message"]
    assert message.startswith("patch: job 0: ") and "the store is closed" in message, message
    assert stderr.endswith(f"Error: {message}\n"), stderr
    assert not (unit_dir / "out.beast2").exists(), "no manifest is written"


@hosted
def test_a_patch_unit_fails_part_way_on_the_one_segment_its_host_cannot_place(tmp_path):
    # Each segment its ops land in refused in turn, the others placed: one of
    # the three is the last its job comes to, after it has written what the ops
    # before it made.
    assert CORPUS_DIR is not None
    begun = 0
    for only in range(HOSTED_OPS):
        unit_dir = tmp_path / f"{HOSTED_CASE}-{only}"
        shutil.copytree(CORPUS_DIR / HOSTED_CASE, unit_dir)
        status, stderr, _together, _answered = _run_hosted(unit_dir, "the store is closed", only)
        assert status == 1, stderr
        refused = [file.name[:-len(".error")] for file in (unit_dir / "base.beast2.segments").glob("*.error")]
        assert len(refused) == 1, f"one segment is refused: {refused}"
        _, result = _decode(unit_dir / "result.beast2")
        outcome = result["outcome"]
        assert outcome.type == "failed", f"the outcome {outcome!r}"
        message = outcome.value["message"]
        assert message.startswith("patch: job 0: ") and message.endswith(
            f"base.beast2.segments/{refused[0]} cannot be placed: the store is closed"), message
        assert not (unit_dir / "out.beast2").exists(), "no manifest is written"
        begun += any((unit_dir / "out.beast2.segments").glob("*.beast2"))
    assert begun > 0, "a job had written a segment before it came to the one refused"


def test_a_unit_that_cannot_be_read_leaves_no_result_and_exits_2(tmp_path):
    garbage = tmp_path / "garbage.beast2"
    garbage.write_bytes(b"not a unit")
    proc = subprocess.run(
        [sys.executable, "-m", "east_py_cli", "exec", str(garbage)], capture_output=True, encoding="utf-8",
    )
    assert proc.returncode == 2
    assert proc.stderr.startswith(f"Error: exec {garbage}: ")


def test_a_unit_given_no_platform_fails_a_program_calling_one_naming_it(tmp_path):
    # A unit whose platforms are empty loads none, so a program calling one
    # fails, naming it: e3 lets a reader run a one-shot on such a unit. The
    # program and its unit are the TypeScript-written fixtures east-c's exec
    # gate runs too; the unit's paths are relative.
    for name in ("platform_call_unit.beast2", "platform_call.beast2"):
        shutil.copy(FIXTURES / name, tmp_path / name)
    proc = subprocess.run(
        [sys.executable, "-m", "east_py_cli", "exec", str(tmp_path / "platform_call_unit.beast2")],
        capture_output=True, encoding="utf-8",
    )
    assert proc.returncode == 1, proc.stderr
    _, result = _decode(tmp_path / "platform_call_result.beast2")
    outcome = result["outcome"]
    assert outcome.type == "failed", f"the outcome {outcome!r}"
    assert "console_log" in outcome.value["message"], outcome.value["message"]
    assert not (tmp_path / "platform_call_output.beast2").exists(), "nothing is written"
