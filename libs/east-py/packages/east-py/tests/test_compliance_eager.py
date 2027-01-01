#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Compliance-replay the TS test corpus through the eager/expression surface (#474).

The same exported spec programs ``test_compliance.py`` runs through
``compile_from_json`` are replayed by ``tests/eager_replay.py`` — the
compiler's twin, with every ``Builtin`` node dispatched through the
user-facing python surface. The corpus is self-asserting, so the whole
expression surface is exercised with zero hand-authored expectations.

Gating discipline — every exported file gates: a file's failing-test set
must EQUAL its ``KNOWN_DIFFS`` pin. A new failure fails CI; a FIXED test
also fails CI until its pin is removed, so the diff list only ratchets
down. Every pin carries its reason: real, named differences between the
eager surface and compiled East, each awaiting either a fix or an explicit
policy blessing. The funnel-only builtin set — builtins with no
user-surface spelling yet — is pinned exactly and may only shrink (#452's
ratchet). Under the strict surface (#625) there is exactly one execution
path, so the old three-mode matrix collapsed to this one
replay.
"""

from __future__ import annotations

import pytest

from tests.eager_replay import EagerEvaluator, Report, load_ir
from tests.test_compliance import SUITE_SUBDIRECTORIES, TEST_IR_DIR, get_test_ir_files, suite_name

# Builtins the corpus exercises that still route through the funnel — the
# measured register gap (#452's ratchet): shrinking it is progress, growing
# it fails here. ArrayGetKeys carries a hand-built getter callback the surface
# derives from the receiver; the formatted-datetime pair takes a pre-tokenized
# token array the namespace sugar builds from a format STRING. Query (#1041)
# is East.jq's: the surface spells a whole call of it as `East.jq(...)`, never
# the builtin alone, so the replay runs the builtin as east-c implements it,
# its query and translation evaluated as any builtin's arguments are.
# MatrixMapElements has no method on either surface.
FUNNEL_ONLY = frozenset({"ArrayGetKeys", "DateTimeParseFormat", "DateTimePrintFormat", "MatrixMapElements", "Query"})

# The eager surface holds a DateTime as python's datetime, whose years are 1 to
# 9999: an instant outside them is refused with python's OverflowError, where
# a compiled function computes with it.
_PYTHON_YEARS = "python's datetime holds the years 1 to 9999"

# An eager map_reduce over an empty Set or Dict raises a ValueError of its own
# words, where a compiled one fails with East's.
_EMPTY_WORDS = "an eager map_reduce of an empty Set or Dict has words of its own"
_OVER_NO_ROWS = frozenset({"0 rows, one answer for all", "0 rows, an answer for each"})

# An eager first_map takes a compiled callback that states an Option; the
# callback of a TypeScript program may state only the `some` it gives.
_STATES_AN_OPTION = "an eager first_map's compiled callback has to state an Option"

# A Vector comes from east-c as a read-only view of it. Each time it goes back, to
# a builtin, it is copied, and the copy is not frozen: a compiled `is` calls two
# reads of one frozen Vector the same, an eager one denies it, even of one Vector
# and itself.
_VECTOR_GOES_BACK_AS_A_COPY = "an eager Vector goes back to east-c as a copy that is not frozen"

# The replay interprets a function, and hands it to a builtin by its IR and the
# values it captured. A function that python compiled crosses as it is, and may
# hold itself.
_HOLDS_ITSELF = "the replay cannot hand over a function that captured itself"

KNOWN_DIFFS: dict[str, tuple[str, frozenset[str]]] = {
    "Callbacks_and_what_they_give": (_STATES_AN_OPTION, frozenset({
        "firstMap with a callback that gives only some finds none over no rows",
        "firstMap with a callback that gives only some finds the first row's",
    })),
    "Callbacks_of_DictMapReduce": (_EMPTY_WORDS, _OVER_NO_ROWS),
    "Callbacks_of_SetMapReduce": (_EMPTY_WORDS, _OVER_NO_ROWS),
    "DateTime": (_PYTHON_YEARS, frozenset({
        "a DateTime moves from one end of its range to the other, to the millisecond",
        "year 0 is a leap year, and the year before it is -1",
    })),
    "East_text_grammar": (_PYTHON_YEARS, frozenset({
        "a year outside 0 to 9999 prints with its sign and six digits, and reads back",
    })),
    "Frozen": (_VECTOR_GOES_BACK_AS_A_COPY, frozenset(
        f"a Vector that a function in a version {version} blob captured is a value under Is where the blob was opened, "
        "and itself where it was decoded" for version in (4, 5))),
    "Patch___Functions": (_HOLDS_ITSELF, frozenset({
        "a function that holds itself, in a variable it captured, is what that variable and the others hold",
    })),
}

# Arms whose OUTCOME is platform-divergent, excluded from BOTH ratchet
# directions. Emptied by the id-based recursive-type rework (#475/#18): the
# formerly-flapping Patch_Fuzz diff/apply arms became well-defined (and
# passing) once PatchType resolved back-references through wrapper scope ids
# instead of depth markers. Repopulate only with evidence of a genuine
# platform flip, naming the arms and the platforms.
UNSTABLE: dict[str, frozenset[str]] = {}

_TOTAL = Report()


def pytest_generate_tests(metafunc):
    if "stem" in metafunc.fixturenames:
        # Each suite by its path under the IR directory: the query suites (#924, #987) are in directories of their own.
        stems = [suite_name(f) for f in get_test_ir_files(subdirectories=SUITE_SUBDIRECTORIES)]
        metafunc.parametrize("stem", stems, ids=stems)


@pytest.mark.skipif(not get_test_ir_files(), reason="no exported IR (run make test-export)")
def test_replay(stem):
    rep = EagerEvaluator().run_program(load_ir(TEST_IR_DIR / f"{stem}.json"))
    _TOTAL.merge(rep)
    failed = {name for name, _ in rep.tests_failed}
    reason, pinned = KNOWN_DIFFS.get(stem, ("", frozenset()))
    unstable = UNSTABLE.get(stem, frozenset())
    new = failed - pinned - unstable
    fixed = pinned - failed - unstable
    assert not new, (
        f"NEW eager-surface failures in {stem}: {sorted(new)} — "
        f"first error: {dict(rep.tests_failed).get(sorted(new)[0], '')[:200]}")
    assert not fixed, (
        f"pinned diffs now PASS in {stem}: {sorted(fixed)} — remove "
        f"them from KNOWN_DIFFS (reason was: {reason})")
    # a (mode, file) may be entirely pinned (some fuzz cases are wholly
    # exotic) — but an unpinned file that ran nothing is a broken replay.
    # Unstable arms drop out of BOTH sides: on the platform where one fails
    # a wholly-pinned stem can run zero tests, and on the other the same arm
    # is absent from `failed` while still sitting in its pin.
    assert rep.tests_passed > 0 or (
        (pinned or unstable) and failed - unstable == pinned - unstable)


@pytest.mark.skipif(not get_test_ir_files(), reason="no exported IR (run make test-export)")
def test_register_gap_is_pinned():
    """Runs after the sweep above (pytest order): the funnel-only set — the
    builtins with no user-surface spelling — may only shrink."""
    if not sum(_TOTAL.routes.values()):
        pytest.skip("no replay data collected")
    seen_funnel = {b for (b, r), v in _TOTAL.routes.items() if r == "funnel" and v}
    new = seen_funnel - FUNNEL_ONLY
    gone = FUNNEL_ONLY - seen_funnel
    assert not new, f"builtins newly off the user surface: {sorted(new)}"
    assert not gone, (
        f"builtins now mapped (or no longer exercised): {sorted(gone)} — "
        "remove them from FUNNEL_ONLY")
    surface = sum(v for (b, r), v in _TOTAL.routes.items() if r == "surface")
    funnel = sum(v for (b, r), v in _TOTAL.routes.items() if r == "funnel")
    assert surface / (surface + funnel) >= 0.90, (surface, funnel)
