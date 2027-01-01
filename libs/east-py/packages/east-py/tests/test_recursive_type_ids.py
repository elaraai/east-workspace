#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The id-based recursive-type scheme (#18, closing the #475/#478 family).

Recursive types are spelled ``Recursive wrapper({id, inner})`` with every
self-reference a ``Recursive ref(id)`` leaf — the same dialect TypeScript
serializes (east/src/type_of_type.ts) and east-c models with its cyclic
wrapper pointers. The old spelling was a de Bruijn depth integer counting
container levels between the reference and its binder; every consumer had to
reproduce the exact same counting walk, and each divergence was a latent bug
(#475 patch types, #478 print/parse, the #34 shared-subtree rebinding).

These tests pin the scheme end to end: construction shape, interning (same
structure → same wrapper and id), alpha-equivalence against foreign ids,
mutual-recursion rejection, PatchType's back-reference semantics, and the
value operations (validation, ordering, print/parse) across recursive
boundaries — including recursion THROUGH a mutable container, which the old
comparer factories wired to a placeholder that was never filled in.
"""

import pytest

from east import (
    ArrayType,
    DictType,
    EastArray,
    EastDict,
    EastSet,
    IntegerType,
    NullType,
    RecursiveTypeRef,
    RefType,
    SetType,
    StringType,
    StructType,
    VariantType,
    is_value_of,
    recursive_type,
    variant,
)
from east.serialization.beast2 import decode_beast2_with_header_for, encode_beast2_with_header_for
from east.serialization.east_parser import parse_east
from east.serialization.east_printer import print_east
from east.types.coercion import assert_value_of, explain_value_of
from east.types.type_of_type import EastTypeType
from east.types.types import PatchType, is_subtype, is_type_equal, type_equal
from east.types.values import EastRef
from east.types.values.structural import EastStruct, EastVariant
from east.utils.ordering import (
    _py_compare_for,
    _py_equal_for,
    _py_is_for,
    compare_for,
    equal_for,
    is_for,
)

LinkedType = recursive_type(
    lambda self: VariantType([
        ("cons", StructType([("head", IntegerType), ("tail", self)])),
        ("nil", NullType),
    ])
)

TreeType = recursive_type(
    lambda self: VariantType([
        ("children", ArrayType(self)),
        ("leaf", IntegerType),
    ])
)


def _case_type(variant_type, name):
    for case in variant_type.value:
        if case["name"] == name:
            return case["type"]
    raise KeyError(name)


# ── construction shape ───────────────────────────────────────────────────────

def test_recursive_type_builds_wrapper_with_ref_leaves():
    assert LinkedType.type == "Recursive"
    payload = LinkedType.value
    assert payload.type == "wrapper"
    rec_id = payload.value["id"]
    tail = _case_type(payload.value["inner"], "cons").value[1]["type"]
    assert tail.type == "Recursive"
    assert tail.value.type == "ref"
    assert tail.value.value == rec_id


def test_recursive_type_ref_builds_the_ref_form():
    r = RecursiveTypeRef(7)
    assert r.type == "Recursive"
    assert r.value.type == "ref"
    assert r.value.value == 7


def test_structurally_identical_recursive_types_intern_to_one_wrapper():
    twin = recursive_type(
        lambda self: VariantType([
            ("cons", StructType([("head", IntegerType), ("tail", self)])),
            ("nil", NullType),
        ])
    )
    assert twin is LinkedType


def test_a_completed_nested_recursive_type_is_allowed():
    outer = recursive_type(
        lambda self: VariantType([
            ("stop", NullType),
            ("more", StructType([("sub", LinkedType), ("next", self)])),
        ])
    )
    sub = _case_type(outer.value.value["inner"], "more").value[0]["type"]
    assert sub is LinkedType


# ── equality family ──────────────────────────────────────────────────────────

def test_foreign_ids_compare_by_alpha_equivalence():
    # A wrapper minted elsewhere (another process, another runtime) carries a
    # different id for the same structure. Plain structural == sees different
    # ids; is_type_equal must still equate them.
    rec_id = LinkedType.value.value["id"]
    foreign_id = rec_id + 100_000
    foreign = EastVariant("Recursive", EastVariant("wrapper", {
        "id": foreign_id,
        "inner": VariantType([
            ("cons", StructType([
                ("head", IntegerType),
                ("tail", EastVariant("Recursive", EastVariant("ref", foreign_id))),
            ])),
            ("nil", NullType),
        ]),
    }))
    assert foreign != LinkedType
    assert is_type_equal(foreign, LinkedType)
    assert is_type_equal(LinkedType, foreign)
    assert type_equal(foreign, LinkedType) is foreign
    assert not is_type_equal(foreign, TreeType)


def test_the_registry_looks_up_by_alpha_normal_structure():
    """The canonical registry is a dict on the wrapper's alpha-normal key,
    not a scan with a structural comparison per entry (#636): a foreign
    wrapper of a known structure keys equal whatever id it carries, resolves
    to the canonical, and adds nothing."""
    from east.types import types as T

    def entries():
        return sum(len(bucket) for bucket in T._recursive_intern.values())

    before = entries()
    rec_id = LinkedType.value.value["id"]
    for k in range(3):
        foreign_id = rec_id + 500_000 + k
        foreign = EastVariant("Recursive", EastVariant("wrapper", {
            "id": foreign_id,
            "inner": VariantType([
                ("cons", StructType([
                    ("head", IntegerType),
                    ("tail", EastVariant("Recursive", EastVariant("ref", foreign_id))),
                ])),
                ("nil", NullType),
            ]),
        }))
        assert T._alpha_key(foreign) == T._alpha_key(LinkedType)
        assert T._intern_recursive_wrapper(foreign) is LinkedType
    assert entries() == before
    assert T._alpha_key(TreeType) != T._alpha_key(LinkedType)
    # a ref names its binder by depth, so nesting depth is part of the key
    assert T._alpha_key(LinkedType)[0] == "wrapper"
    assert T._alpha_key(RecursiveTypeRef(9)) == ("free", 9)


def test_subtype_unwraps_wrappers_and_compares_refs_by_id():
    assert is_subtype(LinkedType, LinkedType)
    assert is_subtype(LinkedType.value.value["inner"], LinkedType)
    assert not is_subtype(LinkedType, TreeType)


# ── construction-time validation ─────────────────────────────────────────────

def test_mutual_recursion_is_rejected():
    with pytest.raises(TypeError, match="SCC size 1"):
        recursive_type(
            lambda outer: StructType([
                ("inner", recursive_type(
                    lambda inner: VariantType([
                        ("stop", NullType),
                        ("via_outer", outer),
                        ("again", inner),
                    ])
                )),
            ])
        )


def test_self_reference_in_set_or_dict_key_is_rejected():
    with pytest.raises(TypeError, match="set keys, dictionary keys"):
        recursive_type(
            lambda self: VariantType([
                ("stop", NullType),
                ("bag", SetType(self)),
            ])
        )
    with pytest.raises(TypeError, match="set keys, dictionary keys"):
        recursive_type(
            lambda self: VariantType([
                ("stop", NullType),
                ("index", DictType(self, IntegerType)),
            ])
        )


# ── PatchType over recursive types (#475/#478, #774) ─────────────────────────

def test_patch_type_of_a_recursive_type_is_replace_only():
    """A recursive type is replace-only — the whole recursive value is the
    unit of change, at the wrapper and at every reference back to it. That
    is the patch type TypeScript declares and every runtime's diff/apply
    produce and consume (#774); an earlier version patched the outer level
    structurally, which no runtime's apply accepted."""
    p = PatchType(LinkedType)
    assert {c["name"] for c in p.value} == {"unchanged", "replace"}
    replace_struct = _case_type(p, "replace")
    assert [f["name"] for f in replace_struct.value] == ["before", "after"]
    assert replace_struct.value[0]["type"] is LinkedType
    assert replace_struct.value[1]["type"] is LinkedType


def test_patch_type_is_the_same_wherever_the_type_occurs():
    """The patch type is a pure function of the type: a recursive type reached
    through a container and the same type bare, side by side, get one patch
    type — the shape the Patch_Fuzz corpus exercises with a nested wrapper
    named several times over (#774). The TypeScript builder writes the same
    types into the IR, which the conformance round trip pins."""
    both = StructType([("a", ArrayType(LinkedType)), ("b", LinkedType), ("c", LinkedType)])
    p = PatchType(both)
    fields = {f["name"]: f["type"] for f in _case_type(p, "patch").value}
    a_element = _case_type(_case_type(fields["a"], "patch").value.value[2]["type"], "update")
    assert a_element is fields["b"]
    assert fields["b"] is fields["c"]
    assert fields["b"] is PatchType(LinkedType)

    outer = recursive_type(
        lambda self: StructType([
            ("first", DictType(StringType, LinkedType)),
            ("second", LinkedType),
            ("next", VariantType([("none", NullType), ("some", self)])),
        ])
    )
    p_outer = PatchType(outer)
    assert {c["name"] for c in p_outer.value} == {"unchanged", "replace"}
    assert _case_type(p_outer, "replace").value[0]["type"] is outer


def test_patch_type_raises_on_a_detached_ref():
    with pytest.raises(ValueError, match="unresolved Recursive ref"):
        PatchType(RecursiveTypeRef(3))


# ── value operations across the recursive boundary ───────────────────────────

def _linked(*items):
    value = variant("nil", None)
    for head in reversed(items):
        value = variant("cons", EastStruct({"head": head, "tail": value}))
    return value


def test_validation_resolves_refs_through_their_wrapper():
    good = _linked(1, 2, 3)
    assert is_value_of(good, LinkedType)
    assert not is_value_of(variant("cons", EastStruct({"head": 1, "tail": 2})), LinkedType)


@pytest.mark.parametrize("leaves", range(6))
def test_validation_looks_at_every_node_of_a_value_east_holds(leaves):
    """A node met before is not looked at again, and is known by its address:
    each read of a C-backed Array makes its element anew, so what was met is
    held, or the next element made where it was would pass for it."""
    Named = recursive_type(
        lambda self: VariantType([
            ("children", ArrayType(self)),
            ("leaf", IntegerType),
            ("name", StringType),
        ])
    )

    def tree(*last):
        row = EastArray(Named, [*(variant("leaf", n) for n in range(leaves)), *last])
        return variant("children", EastArray(Named, [variant("children", row)]))

    assert is_value_of(tree(), TreeType)
    assert not is_value_of(tree(variant("name", "no leaf")), TreeType)


def test_validation_looks_at_a_node_at_each_recursive_type_it_stands_at():
    Named = recursive_type(lambda self: VariantType([("leaf", StringType), ("next", self)]))
    Both = recursive_type(
        lambda self: VariantType([
            ("both", StructType([("number", self), ("name", Named)])),
            ("leaf", IntegerType),
            ("next", self),
        ])
    )

    def holding(number, name):
        return variant("next", variant("both", EastStruct({"number": number, "name": variant("next", name)})))

    number = variant("leaf", 1)
    assert is_value_of(holding(number, variant("leaf", "one")), Both)
    assert not is_value_of(holding(number, number), Both)


#: A recursive type whose value may share a part in every way there is: through
#: each container, and through a struct alone.
NodeType = recursive_type(
    lambda self: VariantType([
        ("array", ArrayType(self)),
        ("dict", DictType(IntegerType, self)),
        ("leaf", IntegerType),
        ("pair", StructType([("left", self), ("right", self)])),
        ("ref", RefType(self)),
        ("set", SetType(IntegerType)),
    ])
)


def _held_by_east(node):
    """``node`` as east-c holds it: each read of a part of it makes a new python object."""
    return EastArray(NodeType, [node])[0]


def _pair(left, right):
    return variant("pair", EastStruct({"left": left, "right": right}))


def _one_ref_twice(below):
    ref = EastRef(below)
    return _held_by_east(_pair(variant("ref", ref), variant("ref", ref)))


#: Each way for a value to hold ``below`` in two places.
TWICE = {
    "an Array of it twice": lambda below: variant("array", EastArray(NodeType, [below, below])),
    "a Dict of it twice": lambda below: variant("dict", EastDict(IntegerType, NodeType, {0: below, 1: below})),
    "a struct of it twice": lambda below: _pair(below, below),
    "one Ref of it twice": _one_ref_twice,
}


def _read_back(of):
    """The type ``of`` as it comes out of beast2, whose parts are made anew at each read."""
    return decode_beast2_with_header_for(EastTypeType)(encode_beast2_with_header_for(EastTypeType)(of))


AS_BUILT_OR_READ = pytest.mark.parametrize(
    "as_given", [lambda of: of, _read_back], ids=["a type as built", "a type read back from bytes"])


@pytest.fixture
def looked_at(monkeypatch):
    """How many values the check of a value at a type looks at."""
    from east.types.values import validation

    check = validation.is_value_of

    def count(value, of):
        looks = 0

        def counting(*args):
            nonlocal looks
            looks += 1
            return check(*args)

        monkeypatch.setattr(validation, "is_value_of", counting)
        assert counting(value, of)
        return looks

    return count


@AS_BUILT_OR_READ
@pytest.mark.parametrize("twice", TWICE)
def test_validation_goes_once_into_what_stands_in_two_places(looked_at, twice, as_given):
    """Each level of the value holds the one below it twice. Gone into at each
    place, a level would double the work of the one below it."""
    of = as_given(NodeType)

    def at(levels):
        value = variant("leaf", 1)
        for _ in range(levels):
            value = TWICE[twice](value)
        return looked_at(value, of)

    assert at(12) - at(8) == at(8) - at(4)


def test_validation_goes_once_into_a_set_that_stands_in_several_places(looked_at):
    def at(places, size):
        shared = variant("set", EastSet(IntegerType, range(size)))
        return looked_at(variant("array", EastArray(NodeType, [shared] * places)), NodeType)

    assert at(9, 50) - at(1, 50) == at(9, 0) - at(1, 0)


@AS_BUILT_OR_READ
def test_validation_ends_for_a_value_that_holds_itself(as_given):
    Named = recursive_type(
        lambda self: VariantType([
            ("children", ArrayType(self)),
            ("leaf", IntegerType),
            ("name", StringType),
        ])
    )
    of = as_given(TreeType)
    row = EastArray(Named, [variant("leaf", 1)])
    row.push_last(variant("children", row))
    try:
        assert is_value_of(variant("children", row), of)
        row.push_last(variant("name", "no leaf"))
        assert not is_value_of(variant("children", row), of)
    finally:
        row.clear()  # or it would hold itself for ever


@AS_BUILT_OR_READ
def test_validation_ends_for_a_ref_that_holds_itself(as_given):
    of = as_given(NodeType)
    ref = _held_by_east(variant("ref", EastRef(variant("leaf", 1)))).value
    ref.value = variant("ref", ref)
    try:
        assert is_value_of(variant("ref", ref), of)
    finally:
        ref.value = variant("leaf", 1)  # or it would hold itself for ever


@pytest.mark.parametrize("check", [is_value_of, assert_value_of, explain_value_of])
def test_validation_converts_a_type_once_however_many_rows_it_checks(monkeypatch, check):
    """A recursive type inside a struct type read back from bytes is made anew
    for each row: converted there, each row would leave a type in east-c."""
    from east import _eastc_bridge

    Row = StructType([("tree", NodeType)])
    rows = EastArray(Row, [EastStruct({"tree": variant("leaf", n)}) for n in range(20)])
    of, convert, converted = _read_back(ArrayType(Row)), _eastc_bridge.canonicalize_type, []

    def counting(typ):
        converted.append(typ)
        return convert(typ)

    monkeypatch.setattr(_eastc_bridge, "canonicalize_type", counting)
    check(rows, of)
    assert len(converted) == 1


def test_assert_and_explain_resolve_recursive_refs():
    # The platform-function output-validation path: assert_value_of walks the
    # declared (recursive) output type. XmlNodeType and BsonValueType route
    # every east-py-io XML/Mongo result through exactly this.
    good = _linked(1, 2)
    assert assert_value_of(good, LinkedType) is good
    assert explain_value_of(good, LinkedType) == []
    bad = variant("cons", EastStruct({"head": 1, "tail": 2}))
    assert explain_value_of(bad, LinkedType)


def test_coerce_to_builds_recursive_values_from_plain_data():
    from east import coerce_to

    plain = {"type": "cons", "value": {
        "head": 1,
        "tail": {"type": "cons", "value": {
            "head": 2,
            "tail": {"type": "nil", "value": None},
        }},
    }}
    v = coerce_to(plain, LinkedType)
    assert is_value_of(v, LinkedType)
    assert equal_for(LinkedType)(v, _linked(1, 2))


def test_ordering_through_a_struct_field_back_reference():
    a, b, c = _linked(1, 2), _linked(1, 2), _linked(1, 3)
    for eq in (equal_for, _py_equal_for):
        assert eq(LinkedType)(a, b)
        assert not eq(LinkedType)(a, c)
    for cmp in (compare_for, _py_compare_for):
        assert cmp(LinkedType)(a, b) == 0
        assert cmp(LinkedType)(a, c) == -1
        assert cmp(LinkedType)(c, a) == 1
    for isf in (is_for, _py_is_for):
        assert isf(LinkedType)(a, a)


def test_ordering_through_a_mutable_container_back_reference():
    # Recursion THROUGH an Array: the old comparer factories parked a None
    # placeholder on their context stack and only swapped the real comparer
    # in AFTER the element comparer had already captured it — a back-edge
    # through Array/Set/Dict/Ref produced a None "comparer" that blew up at
    # call time. The forward-cell registration fixes this by construction.
    def tree(*kids):
        return variant("children", EastArray(TreeType, list(kids)))

    leaf1, leaf2 = variant("leaf", 1), variant("leaf", 2)
    a = tree(leaf1, tree(leaf2))
    b = tree(leaf1, tree(leaf2))
    c = tree(leaf2)
    for eq in (equal_for, _py_equal_for):
        assert eq(TreeType)(a, b)
        assert not eq(TreeType)(a, c)
    for cmp in (compare_for, _py_compare_for):
        assert cmp(TreeType)(a, b) == 0
        assert cmp(TreeType)(a, c) != 0


def test_print_parse_round_trip_of_a_recursive_value():
    value = _linked(10, 20)
    text = print_east(value, LinkedType)
    back = parse_east(LinkedType, text)
    assert equal_for(LinkedType)(value, back)

    nested = variant("children", EastArray(TreeType, [
        variant("leaf", 1),
        variant("children", EastArray(TreeType, [variant("leaf", 2)])),
    ]))
    text = print_east(nested, TreeType)
    back = parse_east(TreeType, text)
    assert equal_for(TreeType)(nested, back)


def test_comparers_reject_a_detached_ref():
    for factory in (equal_for, compare_for, is_for,
                    _py_equal_for, _py_compare_for, _py_is_for):
        with pytest.raises(ValueError, match="unresolved Recursive ref"):
            factory(RecursiveTypeRef(9))


@pytest.mark.parametrize("check", [is_value_of, assert_value_of, explain_value_of])
def test_validation_rejects_a_detached_ref(check):
    with pytest.raises(ValueError, match="Recursive ref 9 outside its wrapper scope"):
        check(variant("nil", None), RecursiveTypeRef(9))


def test_recursive_types_may_key_nothing_but_serve_as_data():
    from east.types.types import is_data_type, is_immutable_type

    assert is_data_type(LinkedType)
    assert is_immutable_type(LinkedType)
    assert not is_immutable_type(recursive_type(
        lambda self: VariantType([
            ("stop", NullType),
            ("many", ArrayType(self)),
        ])
    ))


def test_dict_keyed_by_an_immutable_recursive_type():
    d_type = DictType(LinkedType, StringType)
    key_type = d_type.value["key"]
    assert key_type is LinkedType

    d = EastDict(LinkedType, StringType)
    d[_linked(1)] = "one"
    d[_linked(1, 2)] = "one-two"
    assert d[_linked(1)] == "one"
    assert d[_linked(1, 2)] == "one-two"
    assert len(d) == 2
