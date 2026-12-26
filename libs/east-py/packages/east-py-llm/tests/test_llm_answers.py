#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""What is made of a model's text, with no model: the schema an answer is held to
as it is written, a reply split into its reasoning and its answer, an answer
decoded as a type, and a conversation as text.

The C twin of the last three is east-c-llm's ``tests/test_llm_common.cc``.
"""

from __future__ import annotations

import random
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from east import none, some, variant
from east.serialization.json import encode_json_for
from east.types.types import (
    ArrayType,
    BlobType,
    BooleanType,
    DateTimeType,
    DictType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    RecursiveType,
    RefType,
    SetType,
    StringType,
    StructType,
    VariantType,
)
from east_py_llm._grammar import (
    JsonSchemaPrefixValidator,
    ParseState,
    _datetime_prefix_ok,
    decode_east_json_strict,
    schema_for_east_type,
)
from east_py_llm._tokenizer import (
    ChatMessage,
    check_reasoning,
    format_chat_segments,
    opens_reasoning,
    split_atem_output,
)

Flag = VariantType([("a", NullType), ("b", NullType), ("c", BooleanType)])
Pair = StructType([("x", BooleanType), ("y", BooleanType)])
Slot = StructType([("i", IntegerType), ("b", BooleanType)])
Chain = RecursiveType(
    lambda self: VariantType(
        [("cons", StructType([("h", BooleanType), ("t", self)])), ("nil", NullType)]
    )
)

TYPES: dict[str, Any] = {
    "Boolean": BooleanType,
    "Integer": IntegerType,
    "Float": FloatType,
    "String": StringType,
    "Blob": BlobType,
    "DateTime": DateTimeType,
    "Struct of nothing": StructType([]),
    "Struct holding one": StructType([("e", StructType([])), ("b", BooleanType)]),
    "Struct with a quote in a name": StructType([('a"b\\c', BooleanType), ("é", BooleanType)]),
    "Variant": Flag,
    "Recursive": Chain,
    "Ref": RefType(BooleanType),
    "Array of options": ArrayType(StructType([("i", IntegerType), ("o", OptionType(StringType))])),
    "Set of Boolean": SetType(BooleanType),
    "Set of Null": SetType(NullType),
    "Set of Integer": SetType(IntegerType),
    "Set of Float": SetType(FloatType),
    "Set of DateTime": SetType(DateTimeType),
    "Set of options": SetType(OptionType(BooleanType)),
    "Set of variants": SetType(Flag),
    "Set of structs that end": SetType(Pair),
    "Set of structs that end on a field": SetType(Slot),
    "Dict by Boolean": DictType(BooleanType, IntegerType),
    "Dict by Integer": DictType(IntegerType, BooleanType),
    "Dict by variant": DictType(VariantType([("a", NullType), ("b", NullType)]), NullType),
    "Dict by String": DictType(StringType, StringType),
}

LIKELY = [ch.encode() for ch in '0123456789tfn"[]{},:-.eTZ+\\abuxd ']
ANY = [bytes([b]) for b in range(256)]


def validator(typ: Any) -> JsonSchemaPrefixValidator:
    return JsonSchemaPrefixValidator(schema_for_east_type(typ))


@pytest.mark.parametrize("name", list(TYPES))
def test_an_accepted_prefix_can_always_go_on_or_is_whole(name: str) -> None:
    """Walks of bytes the schema takes, chosen at random: none ends where nothing follows,
    and each that ends whole decodes as the type."""
    check = validator(TYPES[name]).check_bytes
    rng = random.Random(name)
    whole = 0
    for _ in range(30):
        text = b""
        for _ in range(100):
            following = [c for c in LIKELY if check(text + c) != ParseState.INVALID]
            following = following or [c for c in ANY if check(text + c) != ParseState.INVALID]
            if not following:
                assert text and check(text) == ParseState.COMPLETE, f"nothing can follow {text!r}"
                ok, _value, error, _pointer = decode_east_json_strict(TYPES[name], text.decode("utf-8"))
                assert ok, f"{text!r} is whole and does not decode: {error}"
                whole += 1
                break
            text += rng.choice(following)
    assert whole > 0


@pytest.mark.parametrize(
    ("typ", "value"),
    [
        (SetType(BooleanType), {True, False}),
        (SetType(IntegerType), {0, 5, 50, -9223372036854775808, 9223372036854775807}),
        (SetType(FloatType), {0.0, 5.0, 55.0, 0.5, float("inf")}),
        (SetType(OptionType(BooleanType)), {none, some(True), some(False)}),
        (DictType(IntegerType, StringType), {1: "a", 10: "a", 100: 'q"\\é'}),
        (DictType(BooleanType, ArrayType(IntegerType)), {True: [1, 1], False: []}),
        (DateTimeType, datetime(2024, 2, 29, 23, 59, 59, 999000, tzinfo=UTC)),
        (DateTimeType, datetime(1, 1, 1, tzinfo=UTC)),
        (DateTimeType, datetime(9999, 12, 31, 23, 59, 59, tzinfo=UTC)),
        (StructType([('a"b\\c', BooleanType)]), {'a"b\\c': True}),
        (StructType([]), {}),
        (Flag, variant("c", True)),
    ],
)
def test_every_prefix_of_what_east_writes_is_accepted(typ: Any, value: Any) -> None:
    """What refuses a dead end refuses no value's own text on the way to it."""
    text = encode_json_for(typ)(value)
    check = validator(typ).check_bytes
    for end in range(len(text)):
        assert check(text[:end]) != ParseState.INVALID, f"refused {text[:end]!r} of {text!r}"
    assert check(text) == ParseState.COMPLETE


@pytest.mark.parametrize(
    ("typ", "dead", "live"),
    [
        # A comma, or the start of an element, that only a repeat could follow
        (SetType(BooleanType), "[true,false,", "[true,"),
        (SetType(BooleanType), "[true,t", "[true,f"),
        (SetType(IntegerType), '["0","0', '["0","-'),
        (SetType(IntegerType), '["1","1"', '["1","1'),
        (SetType(FloatType), "[5,5]", "[5,5"),
        (SetType(FloatType), "[5,5.0]", "[5,5.0"),
        (SetType(Slot), '[{"i":"0","b":true},{"i":"0","b":t', '[{"i":"0","b":true},{"i":"0","b":'),
        (SetType(Pair), '[{"x":true,"y":true},{"x":true,"y":false},{"x":t', '[{"x":true,"y":true},{"x":t'),
        # A key is held as soon as it is written, before its value
        (DictType(IntegerType, StringType), '[{"key":"1","value":"a"},{"key":"1",', '[{"key":"1","value":"a"},{"key":"1'),
        # A field a struct does not have
        (StructType([]), '{"', "{"),
        # The first digit of a number no month, day, hour, minute or offset has
        (DateTimeType, '"2020-2', '"2020-1'),
        (DateTimeType, '"2021-02-3', '"2021-01-3'),
        (DateTimeType, '"2021-02-29', '"2020-02-29'),
        (DateTimeType, '"2020-01-01T3', '"2020-01-01T2'),
        (DateTimeType, '"2020-01-01T00:6', '"2020-01-01T00:5'),
        (DateTimeType, '"2020-01-01T00:00:00+3', '"2020-01-01T00:00:00+2'),
        # What East's range leaves out
        (DateTimeType, '"0000', '"0001'),
        (DateTimeType, '"0001-01-01T10:30:00+2', '"0001-01-01T10:30:00+1'),
        (DateTimeType, '"0001-01-01T10:30:00+10:4', '"0001-01-01T10:30:00+10:3'),
        (DateTimeType, '"9999-12-31T13:29:59-11', '"9999-12-31T13:29:59-10:3'),
        # Digits of a fraction past the milliseconds East keeps
        (DateTimeType, '"2020-01-01T00:00:00.1234', '"2020-01-01T00:00:00.123'),
    ],
)
def test_a_prefix_nothing_can_finish_is_refused(typ: Any, dead: str, live: str) -> None:
    assert validator(typ).check(dead) == ParseState.INVALID
    assert validator(typ).check(live) == ParseState.PREFIX


def test_a_partial_date_is_accepted_where_east_reads_one_it_can_become() -> None:
    """Every partial month, day and offset, against the dates East's reader takes."""

    def reads(text: str) -> bool:
        return decode_east_json_strict(DateTimeType, f'"{text}"')[0]

    def partials(texts: list[str]) -> set[str]:
        return {text[:end] for text in texts for end in range(1, len(text) + 1)}

    for year in ("0001", "2023", "2024", "1900", "9999"):
        days = [f"{year}-{month:02d}-{day:02d}" for month in range(20) for day in range(40)]
        live = partials([day for day in days if reads(f"{day}T12:00:00Z")])
        for text in partials(days):
            assert _datetime_prefix_ok(text) == (text in live), text

    offsets = [f"{sign}{hour:02d}:{minute:02d}" for sign in "+-" for hour in range(24) for minute in range(0, 60, 3)]
    for time in ("0001-01-01T10:30:00", "0001-01-01T00:00:00.5", "9999-12-31T13:29:59.999", "2024-06-01T12:00:00"):
        live = partials([offset for offset in offsets if reads(time + offset)])
        for text in partials(offsets):
            assert _datetime_prefix_ok(time + text) == (text in live), time + text


def test_a_schema_written_by_hand_is_held_to_what_it_says() -> None:
    """``grammar_override`` takes any JSON Schema, one of a shape East never writes too."""
    odd = JsonSchemaPrefixValidator({"type": "array", "items": {"type": "integer"}, "uniqueItems": True, "x-east-type": "Dict"})
    assert odd.check("[1,2]") == ParseState.COMPLETE
    assert odd.check("[1,1]") == ParseState.INVALID
    loose = JsonSchemaPrefixValidator({"type": "object", "properties": {"a": {"type": "null"}, "b": {"type": "null"}}, "additionalProperties": False})
    assert loose.check('{"b":null,"a":null}') == ParseState.COMPLETE
    assert loose.check('{"b":null,"b') == ParseState.INVALID
    assert loose.check('{"b":null,"a":null,') == ParseState.INVALID


def test_a_recursive_answer_nests_past_ten_levels() -> None:
    deep = '{"type":"cons","value":{"h":true,"t":' * 60 + '{"type":"nil","value":null}' + "}}" * 60
    assert validator(Chain).check(deep) == ParseState.COMPLETE
    assert decode_east_json_strict(Chain, deep)[0]


def test_generation_stops_where_no_token_goes_on_with_the_schema() -> None:
    """A vocabulary without the one character that could follow is an error naming the
    answer so far, not an answer that goes on without its schema."""
    torch = pytest.importorskip("torch")
    from east_py_llm._model import GgufCausalLM

    fixtures = Path(__file__).resolve().parents[5] / "libs" / "east-llm" / "packages" / "east-llm" / "test" / "fixtures"
    lm = GgufCausalLM(str(fixtures / "tiny_llama.gguf"), torch.device("cpu"), torch.float32)
    pieces = [b"" if piece == b"r" else piece for piece in lm.tokenizer.piece_bytes]
    logits = torch.zeros((lm.vocab_size,))
    for greedy in (True, False):
        with pytest.raises(RuntimeError, match=r"under its JSON Schema, which so far is '\[t'"):
            lm._allowed_tokens_for_grammar(
                logits, validator(ArrayType(BooleanType)), b"[t", pieces, lm.tokenizer.eos_ids, greedy=greedy
            )


@pytest.mark.parametrize(
    ("raw", "protocol", "opened", "reasoning", "answer"),
    [
        # The answer opened: what stood before it is the reasoning
        ("think<|eom|><|start|>assistant to=user<|message|>yes<|eot|>", "atem", True, "think", "yes"),
        # It never did: all of it is reasoning, however the reply ended
        ("still thinking", "atem", True, "still thinking", ""),
        ("done thinking<|eom|>", "atem", True, "done thinking", ""),
        ("stopped<|eot|>", "atem", True, "stopped", ""),
        ("  ", "atem", True, None, ""),
        # No reasoning was opened: the reply is the answer
        ("yes<|eot|>", "atem", False, None, "yes"),
        ("yes<|im_end|>", "chatml", False, None, "yes"),
    ],
)
def test_a_reply_is_split_into_its_reasoning_and_its_answer(
    raw: str, protocol: str, opened: bool, reasoning: str | None, answer: str
) -> None:
    assert split_atem_output(raw, protocol, reasoning_opened=opened) == (reasoning, answer)


def test_only_atem_with_an_effort_opens_reasoning() -> None:
    assert opens_reasoning("atem", "low")
    assert not opens_reasoning("atem", "none")
    assert not opens_reasoning("chatml", "low")


def test_an_answer_with_more_after_it_is_not_decoded() -> None:
    for whole in ("true", " true\n"):
        assert decode_east_json_strict(BooleanType, whole) == (True, True, None, None)
    for more in ("true and then prose", "true false", "true}", "", "tru"):
        ok, value, error, _pointer = decode_east_json_strict(BooleanType, more)
        assert (ok, value) == (False, None), more
        assert error, more


@pytest.mark.parametrize(
    ("messages", "texts"),
    [
        ([("user", "What?")], ["What?"]),
        ([("system", "Be brief."), ("user", "What?")], ["Be brief.\nWhat?"]),
        # An answer is a text of its own, as it is where it is written
        ([("user", "What?"), ("assistant", "This.")], ["What?", "\nThis."]),
        ([("user", "a"), ("assistant", "b"), ("user", "c"), ("assistant", "d")], ["a", "\nb\nc", "\nd"]),
        ([("user", ""), ("assistant", "b")], ["\nb"]),
    ],
)
def test_a_raw_conversation_opens_a_text_at_each_answer(messages: list[tuple[str, str]], texts: list[str]) -> None:
    turns = [ChatMessage(role=role, content=content) for role, content in messages]
    segments = format_chat_segments(turns, "raw", "none", add_generation_prompt=True)
    assert segments == [(text, False) for text in texts]


def test_reasoning_is_refused_where_there_is_no_place_for_it() -> None:
    told = [ChatMessage(role="user", content="a"), ChatMessage(role="assistant", content="b", reasoning="why")]
    for protocol in ("chatml", "llama3", "raw"):
        with pytest.raises(RuntimeError) as refused:
            check_reasoning(told, protocol, "llm_generate", "the prompt")
        assert str(refused.value) == (
            f"llm_generate: message 1 of the prompt has reasoning, which the '{protocol}' chat protocol has no place for"
        )
        check_reasoning([ChatMessage(role="assistant", content="b", reasoning="")], protocol, "llm_generate", "the prompt")
    check_reasoning(told, "atem", "llm_generate", "the prompt")
