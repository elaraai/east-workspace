#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""What the bridge remembers by its address it holds until the value is made.

A python container met twice in one value is one container to East, so the
bridge remembers each one it has made, by its address. An address names an
object for only as long as the object lives, and one may go before the value is
whole: a Dict given one key twice lets the first value go, and a sequence may
make its rows as they are read. So each container, and what was made of it, is
held until the whole value is made, and then let go.

It is one container at a type: a python list may stand at two types in one
value, and is a value of its own at each."""

from __future__ import annotations

import weakref
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import numpy as np
import pytest
from east.runtime._compiler_eastc import paged_value_ref_count

from east import (
    ArrayType,
    DateTimeType,
    DictType,
    East,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    RefType,
    SetType,
    StringType,
    StructType,
    VariantType,
    equal_for,
    none,
    recursive_type,
    some,
    struct,
    variant,
)
from east.serialization.beast2 import decode_beast2_with_header_for, encode_beast2_with_header_for
from east.serialization.east_parser import parse_east
from east.serialization.east_printer import print_east
from east.serialization.json import decode_json_for, encode_json_for
from east.types.type_of_type import EastTypeType, IRType
from east.types.values import EastRef
from east.utils._identity import same_value

Ints = ArrayType(IntegerType)
Rows = ArrayType(Ints)

NEW_YEAR = datetime(2026, 1, 1, tzinfo=UTC)
ONE_MILLISECOND = [NEW_YEAR + timedelta(microseconds=1), NEW_YEAR + timedelta(microseconds=2)]

#: Two keys to python that are one to East.
ONE_KEY_TWICE = pytest.mark.parametrize(("key_type", "twice"), [
    pytest.param(DateTimeType, ONE_MILLISECOND, id="two datetimes in one millisecond"),
    pytest.param(FloatType, [float("nan"), float("nan")], id="two NaNs"),
])


def same(of: Any) -> Callable[[Any], Any]:
    """The East function that returns the value of type ``of`` it is given."""
    return East.compile(East.function([of], of, lambda b, value: value))


@pytest.mark.parametrize("others_held", [1, 300], ids=["a small Dict", "a large Dict"])
@ONE_KEY_TWICE
def test_a_dict_given_one_key_twice_holds_the_last_value_it_was_given(key_type, twice, others_held):
    first, second = twice
    others = [NEW_YEAR + timedelta(days=1 + i) if key_type == DateTimeType else float(i) for i in range(others_held)]
    held = same(DictType(key_type, Ints))({first: [1], **{key: [3] for key in others}, second: [2]})
    assert len(held) == 1 + others_held
    assert list(held[first]) == list(held[second]) == [2]
    assert all(list(held[key]) == [3] for key in others)


#: Each kind of container the bridge remembers: its type, and one that holds ``n``.
CONTAINERS: dict[str, tuple[Any, Callable[[int], Any]]] = {
    "an Array of Integers": (Ints, lambda n: [n, n + 1, n + 2]),
    "an Array of Strings": (ArrayType(StringType), lambda n: [f"the text {n}", f"and {n}"]),
    "an Array of Arrays": (Rows, lambda n: [[n], [n, n]]),
    "a Set": (SetType(IntegerType), lambda n: {n, n + 1}),
    "a Dict": (DictType(StringType, IntegerType), lambda n: {"n": n, "m": n + 1}),
    "a Ref": (RefType(IntegerType), lambda n: EastRef(n)),
}


@pytest.mark.parametrize("kind", CONTAINERS)
@ONE_KEY_TWICE
def test_a_container_a_dict_was_given_for_a_key_given_again_is_itself_in_a_later_place(key_type, twice, kind):
    of, holding = CONTAINERS[kind]
    Given = StructType([("by_key", DictType(key_type, of)), ("between", ArrayType(of)), ("again", of)])
    again = East.compile(East.function([Given], of, lambda b, given: given.again))
    shared = holding(7)
    given = {
        "by_key": dict(zip(twice, [shared, holding(20)], strict=True)),
        "between": [holding(n) for n in (30, 40, 50)],
        "again": shared,
    }
    assert equal_for(of)(again(given), same(of)(holding(7)))


def test_a_container_given_twice_is_one_to_east_whatever_became_of_its_first_place():
    Given = StructType([("by_key", DictType(DateTimeType, Ints)), ("again", Ints), ("more", Ints)])

    def body(b, given):
        b.do(given.again.push_last(9))
        return given.more

    shared = [7]
    given = {"by_key": dict(zip(ONE_MILLISECOND, [shared, [8]], strict=True)), "again": shared, "more": shared}
    assert list(East.compile(East.function([Given], Ints, body))(given)) == [7, 9]


class MadeAsRead(Sequence):
    """Rows that are there only while they are read: each read makes its own."""

    def __len__(self) -> int:
        return 4

    def __getitem__(self, at):
        return [2 * at, 2 * at + 1]


#: Each way into East and back: what a value of type ``of`` comes back as.
CROSSINGS: dict[str, Callable[[Any], Callable[[Any], Any]]] = {
    "a call": same,
    "beast2": lambda of: lambda value: decode_beast2_with_header_for(of)(encode_beast2_with_header_for(of)(value)),
    "JSON": lambda of: lambda value: decode_json_for(of)(encode_json_for(of)(value)),
    "East text": lambda of: lambda value: parse_east(of, print_east(value, of)),
}
EACH_CROSSING = pytest.mark.parametrize("crossing", CROSSINGS)


@EACH_CROSSING
@pytest.mark.parametrize("rows", [
    pytest.param(MadeAsRead(), id="a sequence that makes its rows"),
    pytest.param(np.arange(8).reshape(4, 2), id="a numpy array of two dimensions"),
])
def test_rows_made_as_they_are_read_are_each_their_own(rows, crossing):
    crossed = CROSSINGS[crossing](Rows)(rows)
    assert [list(row) for row in crossed] == [[0, 1], [2, 3], [4, 5], [6, 7]]


class OneDictForEachRow(Sequence):
    """Rows read as a cursor may give them: in one dict, filled again at each read."""

    def __init__(self) -> None:
        self.row: dict[str, Any] = {}

    def __len__(self) -> int:
        return 4

    def __getitem__(self, at):
        self.row.update(n=at, children=[])
        return self.row


Numbered = recursive_type(lambda self: StructType([("n", IntegerType), ("children", ArrayType(self))]))


@EACH_CROSSING
@pytest.mark.parametrize(("of", "given", "rows_of"), [
    pytest.param(ArrayType(Numbered), OneDictForEachRow(), lambda crossed: crossed, id="rows"),
    pytest.param(Numbered, {"n": 9, "children": OneDictForEachRow()}, lambda crossed: crossed.children, id="children"),
])
def test_one_dict_filled_again_for_each_recursive_row_is_each_row(of, given, rows_of, crossing):
    crossed = CROSSINGS[crossing](of)(given)
    assert [row.n for row in rows_of(crossed)] == [0, 1, 2, 3]


@EACH_CROSSING
@pytest.mark.parametrize(("second_type", "second"), [
    pytest.param(ArrayType(FloatType), "[2.0, 1.0, 2.0]", id="an Array of Integers, then of Floats"),
    pytest.param(SetType(IntegerType), "{1,2}", id="an Array, then a Set"),
])
def test_a_list_at_two_types_is_a_value_at_each(second_type, second, crossing):
    Given = StructType([("first", Ints), ("second", second_type)])
    shared = [2, 1, 2]
    crossed = CROSSINGS[crossing](Given)({"first": shared, "second": shared})
    # As East prints each at its type: to python 2 is 2.0
    assert print_east(crossed.first, Ints) == "[2, 1, 2]"
    assert print_east(crossed.second, second_type) == second


@EACH_CROSSING
def test_an_empty_list_at_two_types_is_a_value_at_each(crossing):
    Given = StructType([("numbers", Ints), ("names", ArrayType(StringType))])
    nothing = []
    crossed = CROSSINGS[crossing](Given)({"numbers": nothing, "names": nothing})
    crossed.numbers.push_last(1)
    assert len(crossed.names) == 0


@EACH_CROSSING
def test_a_list_met_again_at_a_type_is_the_one_made_at_it(crossing):
    at_each = [("integers", Ints), ("floats", ArrayType(FloatType)), ("set", SetType(IntegerType))]
    Given = StructType([*at_each, *((f"{name}_again", of) for name, of in at_each)])
    shared = [7]
    crossed = CROSSINGS[crossing](Given)({field["name"]: shared for field in Given.value})
    crossed.integers.push_last(8)
    crossed.floats.push_last(0.5)
    crossed.set.add(9)
    assert list(crossed.integers) == list(crossed.integers_again) == [7, 8]
    assert list(crossed.floats) == list(crossed.floats_again) == [7.0, 0.5]
    assert list(crossed.set) == list(crossed.set_again) == [7, 9]


@EACH_CROSSING
@pytest.mark.parametrize(("of", "given"), [
    pytest.param(DictType(StringType, IntegerType), {"a": 1}, id="a Dict"),
    pytest.param(RefType(IntegerType), EastRef(1), id="a Ref"),
])
def test_a_dict_or_a_ref_met_twice_is_one(of, given, crossing):
    crossed = CROSSINGS[crossing](StructType([("first", of), ("again", of)]))({"first": given, "again": given})
    assert same_value(crossed.first, crossed.again)


def test_a_list_is_one_at_a_type_that_has_two_addresses():
    # A type that holds the type of IR, read back from bytes, is made anew in east-c
    write, read = encode_beast2_with_header_for(EastTypeType), decode_beast2_with_header_for(EastTypeType)
    Given = StructType([("first", ArrayType(IRType)), ("again", read(write(ArrayType(IRType))))])
    shared = []
    crossed = CROSSINGS["beast2"](Given)({"first": shared, "again": shared})
    assert same_value(crossed.first, crossed.again)


@EACH_CROSSING
def test_a_list_in_a_recursive_value_and_beside_it_is_one(crossing):
    Tree = recursive_type(lambda self: VariantType([("children", ArrayType(self)), ("leaf", IntegerType)]))
    Given = StructType([("tree", Tree), ("rows", ArrayType(Tree))])
    shared = [variant("leaf", 1)]
    crossed = CROSSINGS[crossing](Given)({"tree": variant("children", shared), "rows": shared})
    crossed.rows.push_last(variant("leaf", 2))
    assert [leaf.value for leaf in crossed.tree.value] == [1, 2]


@pytest.mark.parametrize(("tree_type", "leaf", "named_twice", "named"), [
    pytest.param(
        recursive_type(lambda self: StructType([("left", OptionType(self)), ("right", OptionType(self))])),
        struct({"left": none, "right": none}), lambda child: struct({"left": some(child), "right": some(child)}),
        lambda tree: (tree.left.value, tree.right.value), id="a Struct"),
    pytest.param(
        recursive_type(lambda self: VariantType([("leaf", NullType), ("pair", StructType([("left", self), ("right", self)]))])),
        variant("leaf", None), lambda child: variant("pair", {"left": child, "right": child}),
        lambda tree: (tree.value.left, tree.value.right), id="a Variant"),
])
def test_a_recursive_value_that_names_a_child_twice_at_each_level_comes_back_naming_one(tree_type, leaf, named_twice, named):
    # Made by its paths, which each level doubles, one of 64 levels would never end
    levels = 10
    tree = leaf
    for _ in range(levels):
        tree = named_twice(tree)
    crossed = same(tree_type)(tree)
    for _ in range(levels):
        left, right = named(crossed)
        assert left is right
        crossed = left


class Watched(list):
    """A list that a weak reference can be taken of."""


def test_what_was_held_is_let_go_once_the_value_is_made():
    Given = StructType([("by_key", DictType(DateTimeType, Ints)), ("again", Ints)])
    again = East.compile(East.function([Given], Ints, lambda b, given: given.again))
    shared = Watched([7])
    watched = weakref.ref(shared)
    made = again({"by_key": dict(zip(ONE_MILLISECOND, [shared, [8]], strict=True)), "again": shared})
    del shared
    assert watched() is None
    assert paged_value_ref_count(made._c_ptr) == 1  # the result's own reference, and no other


def test_what_was_held_is_let_go_when_the_value_cannot_be_made():
    encode = encode_beast2_with_header_for(StructType([("rows", Rows), ("name", StringType)]))
    row = Watched([7])
    watched = weakref.ref(row)
    with pytest.raises(TypeError):
        encode({"rows": [row], "name": 5})
    del row
    assert watched() is None
