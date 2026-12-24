#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""JSON Schema emission for East types — the python half of the contract.

The schema describes what a strict reader accepts, so a producer validating
against it cannot send a payload that would then be rejected. It pins the
ENCODER's canonical output for Integer and Blob, and RFC 3339's date-time — the
standard ``format`` — for DateTime, which every decoder reads; and it must
match the TypeScript implementation byte for byte — the two languages hand the
same partner the same document.
"""

import hashlib
import json
import re

import pytest

from east.serialization.json_schema import (
    EAST_JSON_PATTERNS,
    json_schema_for,
    json_schema_text,
)
from east.types.types import (
    ArrayType,
    AsyncFunctionType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    FloatType,
    FunctionType,
    IntegerType,
    MatrixType,
    NeverType,
    NullType,
    RecursiveType,
    RefType,
    SetType,
    StringType,
    StructType,
    VariantType,
    VectorType,
)

RECURSIVE_TYPE = RecursiveType(
    lambda self: VariantType(
        [("nil", NullType), ("cons", StructType([("head", IntegerType), ("tail", self)]))]
    )
)


def option(inner):
    """The Option encoding, spelled as the variant it is."""
    return VariantType([("none", NullType), ("some", inner)])


# The ordinary linked list: an Option of the struct itself, flat at every depth.
CHAIN_TYPE = RecursiveType(lambda self: StructType([("head", IntegerType), ("next", option(self))]))


# The corpus the cross-language digest is taken over. The TypeScript suite
# holds the same list in the same order (json_schema.spec.ts).
CORPUS = [
    ("Null", NullType),
    ("Boolean", BooleanType),
    ("Integer", IntegerType),
    ("Float", FloatType),
    ("String", StringType),
    ("DateTime", DateTimeType),
    ("Blob", BlobType),
    ("Array", ArrayType(IntegerType)),
    ("Set", SetType(StringType)),
    ("Dict", DictType(StringType, IntegerType)),
    ("Struct", StructType([("a", StringType), ("b", IntegerType), ("c", DateTimeType)])),
    ("Variant", VariantType([("ok", IntegerType), ("err", StringType)])),
    ("Option", option(StringType)),
    ("Ref", RefType(IntegerType)),
    ("Vector", VectorType(FloatType)),
    ("Matrix", MatrixType(IntegerType)),
    (
        "nested",
        ArrayType(
            StructType(
                [
                    ("id", IntegerType),
                    ("tags", SetType(StringType)),
                    ("note", option(StringType)),
                    ("when", DateTimeType),
                ]
            )
        ),
    ),
    ("recursive", RECURSIVE_TYPE),
    ("arrayRecursive", ArrayType(RECURSIVE_TYPE)),
    # Every form an Option takes: flat over each kind of payload, and tagged
    # over the two payloads that can themselves be null.
    ("optionInteger", option(IntegerType)),
    ("optionNull", option(NullType)),
    ("optionOption", option(option(StringType))),
    ("optionVariant", option(VariantType([("ok", NullType), ("err", StringType)]))),
    ("arrayOption", ArrayType(option(StringType))),
    ("dictOption", DictType(StringType, option(IntegerType))),
    ("optionRecursive", option(RECURSIVE_TYPE)),
    ("chain", CHAIN_TYPE),
    # Fields named like integers (#1574): the properties as a JavaScript object
    # lists them, `required` in the struct's order
    ("integerNamed", StructType([("b", IntegerType), ("10", StringType), ("2", FloatType)])),
]

DRAFTS = ("2020-12", "draft-07", "openapi-3.0")


def test_matches_the_cross_language_corpus_digest():
    """The TypeScript suite asserts this same digest over the same corpus.

    Two languages agreeing on one hash is what keeps a partner from being handed
    different contracts. Changing the emitted bytes deliberately means updating
    both constants, which is the point.
    """
    lines = []
    for draft in DRAFTS:
        for name, typ in CORPUS:
            document = json.dumps(json_schema_for(typ, draft=draft), separators=(",", ":"))
            lines.append(f"{draft}|{name}={document}")
    assert len(lines) == 84
    digest = hashlib.sha256("\n".join(lines).encode("utf-8")).hexdigest()
    assert digest == "0f966637f10e01fc874c3f7df2c16244177e19ff295f0ebde5cd28c15650bb77"


def test_stamps_schema_for_the_releases_that_carry_one():
    assert (
        json_schema_for(StringType)["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    )
    assert (
        json_schema_for(StringType, draft="draft-07")["$schema"]
        == "http://json-schema.org/draft-07/schema#"
    )
    # An OpenAPI 3.0 schema object lives inside an OpenAPI document.
    assert "$schema" not in json_schema_for(StringType, draft="openapi-3.0")


@pytest.mark.parametrize(
    "text",
    ["0", "1", "-1", "42", "9223372036854775807", "-9223372036854775808"],
)
def test_integer_pattern_accepts_the_i64_range(text):
    assert re.match(EAST_JSON_PATTERNS.integer, text)


@pytest.mark.parametrize(
    "text",
    [
        "9223372036854775808",  # one past the ceiling
        "-9223372036854775809",  # one past the floor
        "18446744073709551615",  # an unsigned 64-bit id
        "9999999999999999999",  # what the naive pattern would admit
        "0x10",
        "0b101",
        "0o17",
        " 7 ",
        "+7",
        "007",
        "-0",
        "",
        "1e3",
        "7.5",
    ],
)
def test_integer_pattern_rejects_what_the_encoder_never_emits(text):
    """Every one of these is swallowed by ``int()`` or the historic decoder."""
    assert re.match(EAST_JSON_PATTERNS.integer, text) is None


@pytest.mark.parametrize("draft", DRAFTS)
def test_datetime_is_the_date_time_format_with_no_pattern(draft):
    """Every decoder reads any RFC 3339 date-time, so the contract is the standard format.

    A partner's validator and code generator already know ``format: "date-time"``;
    the regex it replaced described only the encoder's own ``+00:00`` form.
    """
    schema = json_schema_for(DateTimeType, draft=draft)
    schema.pop("$schema", None)
    assert schema == {"type": "string", "format": "date-time", "x-east-type": "DateTime"}


def test_no_datetime_pattern_is_published():
    """The readers take the whole format, which no regex can carry."""
    assert not hasattr(EAST_JSON_PATTERNS, "datetime")


def test_patterns_spell_every_digit_as_an_ascii_class():
    """``\\d`` is any Unicode digit to python's ``re``.

    A partner validating with a python engine would pass a value written in
    Arabic-Indic digits that the reader then refuses, so the contract spells
    every digit class ``[0-9]`` and reads the same on every engine.
    """
    for pattern in (EAST_JSON_PATTERNS.integer, EAST_JSON_PATTERNS.blob):
        assert "\\d" not in pattern


@pytest.mark.parametrize("text", ["0xDEADBEEF", "0x123", "deadbeef", "0xgg"])
def test_blob_pattern_rejects_non_canonical_text(text):
    assert re.match(EAST_JSON_PATTERNS.blob, text) is None


def test_blob_pattern_accepts_lowercase_hex():
    assert re.match(EAST_JSON_PATTERNS.blob, "0x")
    assert re.match(EAST_JSON_PATTERNS.blob, "0xdeadbeef")


def test_struct_is_closed_and_fully_required():
    schema = json_schema_for(StructType([("a", StringType), ("b", BooleanType)]))
    assert schema["type"] == "object"
    assert schema["required"] == ["a", "b"]
    assert schema["additionalProperties"] is False


def test_struct_named_like_integers_lists_properties_as_a_javascript_object():
    """The TypeScript twin's document, byte for byte (#1574).

    A JavaScript object lists "2" and "10" first, in numeric order, so the
    properties do too; ``required`` keeps the struct's order, which both
    readers take back.
    """
    schema = json_schema_for(StructType([("b", IntegerType), ("10", StringType), ("2", FloatType)]))
    assert schema["required"] == ["b", "10", "2"]
    assert list(schema["properties"]) == ["2", "10", "b"]


def test_variant_pins_each_tag():
    schema = json_schema_for(VariantType([("ok", IntegerType), ("err", StringType)]))
    # VariantType sorts its cases, so the order is fixed by the type.
    tags = [alt["properties"]["type"]["const"] for alt in schema["oneOf"]]
    assert tags == ["err", "ok"]


def test_openapi_uses_an_enum_where_the_release_has_no_const():
    schema = json_schema_for(
        VariantType([("ok", IntegerType), ("err", StringType)]), draft="openapi-3.0"
    )
    tag = schema["oneOf"][0]["properties"]["type"]
    assert tag["enum"] == ["err"]
    assert "const" not in tag


def test_option_is_null_or_its_payload_annotated():
    """The one type-directed choice of form East JSON makes.

    An Option whose payload can never encode as null is null or the payload,
    and the null alternative is the release's own spelling of Null.
    """
    assert json_schema_for(option(StringType), draft="draft-07") == {
        "$schema": "http://json-schema.org/draft-07/schema#",
        "oneOf": [{"type": "null"}, {"type": "string"}],
        "x-east-type": "Option",
    }
    assert json_schema_for(option(StringType), draft="openapi-3.0") == {
        "oneOf": [{"nullable": True, "enum": [None]}, {"type": "string"}],
        "x-east-type": "Option",
    }
    # A variant is always an object, so it is a flat payload.
    inner = json_schema_for(option(VariantType([("ok", NullType), ("err", StringType)])))
    assert inner["x-east-type"] == "Option"
    assert inner["oneOf"][0] == {"type": "null"}


@pytest.mark.parametrize("typ", [option(NullType), option(option(StringType))])
def test_option_keeps_the_tagged_form_where_the_payload_can_be_null(typ):
    """some(none) must stay distinct from none, and some(null) from none."""
    schema = json_schema_for(typ)
    assert "x-east-type" not in schema
    assert [alt["properties"]["type"]["const"] for alt in schema["oneOf"]] == ["none", "some"]


def test_option_judges_a_recursive_payload_by_what_the_wrapper_encodes():
    schema = json_schema_for(CHAIN_TYPE)
    assert schema["$defs"]["Recursive1"]["properties"]["next"] == {
        "oneOf": [{"type": "null"}, {"$ref": "#/$defs/Recursive1"}],
        "x-east-type": "Option",
    }
    assert json_schema_for(option(CHAIN_TYPE))["x-east-type"] == "Option"


def test_null_has_no_null_type_on_openapi():
    assert json_schema_for(NullType, draft="openapi-3.0") == {"nullable": True, "enum": [None]}


def test_recursive_lifts_into_defs_named_by_encounter_order():
    schema = json_schema_for(RECURSIVE_TYPE)
    assert schema["$ref"] == "#/$defs/Recursive1"
    assert "Recursive1" in schema["$defs"]
    # Scope ids come from a process-global counter, so a document keyed on them
    # would differ between runs and between languages.
    assert schema == json_schema_for(RECURSIVE_TYPE)


def test_recursive_uses_the_release_definitions_keyword():
    schema = json_schema_for(RECURSIVE_TYPE, draft="draft-07")
    assert schema["$ref"] == "#/definitions/Recursive1"
    assert "definitions" in schema
    assert "$defs" not in schema


@pytest.mark.parametrize(
    ("typ", "message"),
    [
        (NeverType, "cannot describe Never"),
        (FunctionType([], IntegerType), "cannot describe Function"),
        (AsyncFunctionType([], IntegerType), "cannot describe AsyncFunction"),
        (StructType([("f", FunctionType([], IntegerType))]), "cannot describe Function"),
    ],
)
def test_refuses_types_with_no_json_form(typ, message):
    with pytest.raises(TypeError, match=message):
        json_schema_for(typ)


def test_refuses_a_release_it_does_not_emit():
    with pytest.raises(ValueError, match='unsupported draft "draft-04"'):
        json_schema_for(StringType, draft="draft-04")  # type: ignore[arg-type]


def test_empty_draft_defaults_to_2020_12_and_schema_text_matches_dict():
    text = json_schema_text(StringType, draft="")
    assert text == json.dumps(json_schema_for(StringType), separators=(",", ":"))
