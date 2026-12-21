#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""A struct's field is read whatever it is called (#2031).

A field wins over a method of its name, as the TypeScript ``StructExpr``
defines a property per field over its prototype's methods: ``field``,
``keys`` and the comparisons (``equals``, ``lt``, ``gte``, …) are ordinary
field names. A field named ``field`` used to take the method every other
read went through, so no other field of that struct could be read, as an
attribute or as an item. An item reads a field of any name, the two an
expression keeps for itself (``ir``, ``east_type``) among them, and the
printer spells a field read by the same rule, so a printed program reads
the field it means."""

from __future__ import annotations

import math

import pytest
from east.runtime._compiler_eastc import diff_ir

from east import East
from east.codegen import to_python_source
from east.expression.errors import ExpressionError
from east.expression.expr.struct import StructExpression, attribute_reads_field
from east.types.types import BooleanType, StringType, StructType

Group = StructType([("field", StringType), ("bucket", StringType)])
GROUP = {"field": "F", "bucket": "B"}


def _read(struct_type, how):
    """An East function reading one String field of its struct argument."""

    @East.function([struct_type], StringType)
    def read(b, g):
        return how(g)

    return read


@pytest.mark.parametrize(("how", "expected"), [
    (lambda g: g.field, "F"),
    (lambda g: g.bucket, "B"),
    (lambda g: g["field"], "F"),
    (lambda g: g["bucket"], "B"),
    (lambda g: getattr(g, "bucket"), "B"),  # noqa: B009 - the lookup by name is the point
], ids=["g.field", "g.bucket", "g['field']", "g['bucket']", "getattr(g, 'bucket')"])
def test_a_struct_with_a_field_named_field_reads_every_field(how, expected):
    assert _read(Group, how)(GROUP) == expected


def test_a_struct_with_a_field_named_field_unpacks_into_a_changed_copy():
    @East.function([Group], Group)
    def rebucket(b, g):
        return {**g, "bucket": g.field + g["bucket"]}

    out = rebucket(GROUP)
    assert (out["field"], out["bucket"]) == ("F", "FB")


#: Every public name of the class: what a field of that name takes over. Read
#: from the class, so a method added to it or to ``Expression`` is held too.
METHOD_NAMES = sorted(n for n in dir(StructExpression) if not n.startswith("_") and n not in ("ir", "east_type"))


def test_the_names_a_field_takes_over_are_the_class_s_own():
    for name in ("field", "keys", "equals", "not_equals", "eq", "ne", "lt", "lte", "gt", "gte", "less", "greater"):
        assert name in METHOD_NAMES, name
    assert all(attribute_reads_field(name) for name in METHOD_NAMES)


@pytest.mark.parametrize("name", METHOD_NAMES)
def test_a_field_named_as_a_method_wins_as_an_attribute_and_reads_as_an_item(name):
    struct_type = StructType([(name, StringType), ("other", StringType)])
    value = {name: "X", "other": "O"}
    assert _read(struct_type, lambda g: getattr(g, name))(value) == "X"
    assert _read(struct_type, lambda g: g[name])(value) == "X"
    assert _read(struct_type, lambda g: g.other)(value) == "O"
    assert _read(struct_type, lambda g: g["other"])(value) == "O"


@pytest.mark.parametrize("name", ["equals", "eq", "ne", "lt", "le", "gt", "ge", "less_than"])
def test_the_operators_compare_a_struct_whose_field_took_the_method_s_name(name):
    struct_type = StructType([(name, StringType)])

    @East.function([struct_type, struct_type], BooleanType)
    def same(b, x, y):
        return x == y

    @East.function([struct_type, struct_type], BooleanType)
    def before(b, x, y):
        return x < y

    assert same({name: "a"}, {name: "a"}) is True
    assert same({name: "a"}, {name: "b"}) is False
    assert before({name: "a"}, {name: "b"}) is True
    assert before({name: "b"}, {name: "a"}) is False


#: Names an attribute never reads a field by: the two an expression keeps for
#: itself, a private name, a python keyword, and what is not a name at all.
ITEM_ONLY = ["ir", "east_type", "_private", "__dunder__", "class", "my-key", "2nd", ""]


@pytest.mark.parametrize("name", ITEM_ONLY)
def test_an_item_reads_a_field_an_attribute_does_not(name):
    assert attribute_reads_field(name) is False
    struct_type = StructType([(name, StringType), ("other", StringType)])
    value = {name: "X", "other": "O"}
    assert _read(struct_type, lambda g: g[name])(value) == "X"
    assert _read(struct_type, lambda g: g.other)(value) == "O"


def test_a_struct_with_a_field_named_keys_has_no_keys_to_unpack_by():
    """The field wins, so python's ``**`` finds a String where it looks for
    the ``keys`` method: the fields are named one by one instead."""
    keyed = StructType([("keys", StringType), ("other", StringType)])

    @East.function([keyed], keyed)
    def named(b, g):
        return {"keys": g.keys, "other": g["other"]}

    out = named({"keys": "K", "other": "O"})
    assert (out["keys"], out["other"]) == ("K", "O")

    with pytest.raises(ExpressionError, match="calling a non-function expression"):
        @East.function([keyed], keyed)
        def unpacked(b, g):
            return {**g}


Mixed = StructType([
    ("field", StringType), ("lt", StringType), ("keys", StringType), ("bucket", StringType),
    ("ir", StringType), ("east_type", StringType), ("_private", StringType), ("class", StringType),
    ("my-key", StringType),
])
MIXED = {"field": "a", "lt": "b", "keys": "c", "bucket": "d", "ir": "e", "east_type": "f", "_private": "g",
         "class": "h", "my-key": "i"}


@East.function([Mixed], StringType)
def every_field(b, g):
    return (g.field + g.lt + g.keys + g.bucket + g["ir"] + g["east_type"] + g["_private"] + g["class"]
            + g["my-key"])


def test_the_printer_spells_each_field_read_so_that_it_reads_the_field(tmp_path):
    src = to_python_source(every_field, width=math.inf)
    for spelled in ["g.field", "g.lt", "g.keys", "g.bucket", "g['ir']", "g['east_type']", "g['_private']",
                    "g['class']", "g['my-key']"]:
        assert spelled in src, f"{spelled}\n{src}"
    # never the method a field named `field` takes, and never an attribute the expression keeps
    assert ".field(" not in src and "g.ir" not in src and "g.east_type" not in src, src
    path = tmp_path / "every_field.py"
    path.write_text(src, encoding="utf-8")
    namespace: dict = {}
    exec(compile(src, str(path), "exec"), namespace)
    assert diff_ir(every_field._east_ir, namespace["main"]._east_ir) is None
    assert to_python_source(namespace["main"], width=math.inf) == src
    assert namespace["main"](MIXED) == every_field(MIXED) == "abcdefghi"
