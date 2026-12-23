#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``docs/conventions/EAST_PY_INTEROP.md`` §8, "What enforces this", held to
what it says.

The page's table names, for each of its sections, the rule that reads the
mistake at edit time and what refuses it at build or run time. A rule renamed
or dropped, or a refusal that stopped being raised, would leave the page
promising a check nobody runs. So: every rule the table names is a rule, the
host value rules it lists are the registry's, and each refusal in its last
column is raised here. The build's refusals of §3 and §5 are pinned beside the
rules that mirror them (``tests/diagnostics``, "one message, two moments").
"""

from __future__ import annotations

import json
import operator
import re
from pathlib import Path

import numpy as np
import pytest
from east.runtime._compiler_eastc import freeze_value

from east import (
    ArrayType,
    East,
    EastArray,
    EastMatrix,
    EastStruct,
    EastTypeError,
    EastVector,
    FloatType,
    IntegerType,
    OptionType,
    StructType,
    assert_value_of,
    equal_for,
    some,
)
from east.diagnostics import HOST_VALUE_RULES, RULES_BY_NAME
from east.runtime.errors import EastError

PAGE =Path(__file__).resolve().parents[5] / "docs" / "conventions" / "EAST_PY_INTEROP.md"
HEADING = "## 8. What enforces this"
RULE = re.compile(r"`((?:no|prefer|body)-[a-z-]+)`")


def _page() -> str:
    if not PAGE.is_file():
        pytest.skip("the convention page is the monorepo's, and this is not a checkout of it")
    return PAGE.read_text(encoding="utf-8")


def _rows() -> list[list[str]]:
    """The table's rows, a list of cells each, its header aside."""
    section = _page().split(HEADING, 1)[1]
    lines = [line for line in section.splitlines() if line.startswith("| ")]
    return [[cell.strip() for cell in line.strip().strip("|").split("|")] for line in lines[1:]]


# ── the table against the page and the registry ─────────────────────────────


def test_the_table_has_a_row_for_every_section_before_it():
    sections = re.findall(r"^## (\d+)\. ", _page(), flags=re.MULTILINE)
    assert sections[-1] == "8", "the table's section is the page's last"
    assert [row[0].split()[0] for row in _rows()] == sections[:-1]


def test_every_rule_the_table_names_is_a_rule():
    rows = _rows()
    named = {name for row in rows for name in RULE.findall(row[1])}
    assert named and named <= set(RULES_BY_NAME), sorted(named - set(RULES_BY_NAME))
    for row in rows:
        assert row[1] == "none" or RULE.findall(row[1]), f"§{row[0]} names no rule and does not say none"
        assert row[2], f"§{row[0]} says nothing of build or run time"


def test_the_host_value_rules_the_page_lists_are_the_registrys():
    section = _page().split(HEADING, 1)[1]
    paragraph = next(p for p in section.split("\n\n") if "`HOST_VALUE_RULES`" in p)
    assert set(RULE.findall(paragraph)) == set(HOST_VALUE_RULES)


# ── the last column: each refusal is raised ─────────────────────────────────


def test_1_ordering_a_decoded_variant_raises():
    # `operator.lt`, since `<` written out is the mistake the rule reads
    with pytest.raises(TypeError):
        operator.lt(some(3), some(4))


@pytest.mark.parametrize("held", [
    lambda: some(3),
    lambda: EastArray(IntegerType, [1, 2]),
], ids=["variant", "array"])
def test_1_the_json_text_of_a_decoded_value_raises(held):
    with pytest.raises(TypeError, match="is not JSON serializable"):
        json.dumps(held())


def test_1_the_json_text_of_plain_data_is_not_the_data():
    # each text held against the string it is: two texts compared is the mistake the rule reads
    assert json.dumps({"a": 1, "b": 2}) == '{"a": 1, "b": 2}'
    assert json.dumps({"b": 2, "a": 1}) == '{"b": 2, "a": 1}'
    assert {"a": 1, "b": 2} == {"b": 2, "a": 1}, "equal data, two texts"
    assert json.dumps((1, 2)) == "[1, 2]" and (1, 2) != [1, 2], "a tuple's text is a list's"
    assert json.dumps({1: "a"}) == '{"1": "a"}' and {1: "a"} != {"1": "a"}, "an int key's text is a string's"


def test_1_what_nothing_holds_python_parts_from_east_on_floats():
    nan = float("nan")
    held, other = EastArray(FloatType, [nan]), EastArray(FloatType, [nan])
    assert held != other and equal_for(ArrayType(FloatType))(held, other)
    assert operator.eq(0.0, -0.0) and not equal_for(FloatType)(0.0, -0.0)
    assert sorted([2.0, nan, 1.0])[0] == 2.0, "python leaves a NaN where it finds it"
    assert list(EastArray(FloatType, [2.0, nan, 1.0]).sort())[:2] == [1.0, 2.0]


def test_2_a_dict_is_refused_where_a_variant_is_declared():
    # read from JSON, as such a dict usually arrives: written out it is the mistake the rule reads
    shaped = json.loads('{"type": "some", "value": 5}')
    with pytest.raises(EastTypeError, match="expected Variant, got dict"):
        assert_value_of(shaped, OptionType(IntegerType))


def test_4_a_platform_function_checks_what_it_returns():
    item = StructType([("price", FloatType), ("qty", IntegerType)])

    @East.platform_function(inputs=[IntegerType], output=item)
    def priced(qty):
        return EastStruct({"price": 1, "qty": qty})  # an int where a Float is declared

    with pytest.raises(EastTypeError, match=r"declared output: expected Float, got int \(at \$\.output\.price\)"):
        priced(2)


@pytest.mark.parametrize("build", [
    lambda buffer: EastVector(FloatType, buffer),
    lambda buffer: EastMatrix(FloatType, buffer.reshape(1, 2)),
], ids=["vector", "matrix"])
def test_6_a_buffer_that_is_not_the_elements_storage_is_refused(build):
    with pytest.raises(TypeError, match="not valid Float storage"):
        build(np.array([1, 2], dtype=np.int64))


def test_7_mutating_a_frozen_value_raises():
    held = freeze_value(ArrayType(IntegerType), EastArray(IntegerType, [3, 1, 2]))

    @East.function([ArrayType(IntegerType)], IntegerType)
    def push(b, xs):
        b.do(xs.push_last(4))
        return xs.size()

    with pytest.raises(EastError, match="cannot mutate a frozen value"):
        push(held)
