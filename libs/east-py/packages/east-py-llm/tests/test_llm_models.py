#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Which models and schemas the engine runs: what it knows, as llama.cpp has it, and an error by name for the rest.

``fixtures/llama_cpp_pieces.json`` is texts as llama.cpp's own ``llama_vocab_regex_split`` cuts them, by the rule,
characters of every Unicode category among them. ``test_llm_interchange.py`` holds the tokens of a whole vocabulary,
and the log-probabilities of each architecture, to the C runtime's.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pytest
import torch
from east import array, none, some, struct, variant
from east.types.types import IntegerType, StringType
from east_py_llm import (
    LlmBaseModelRefType,
    LlmInferConfigType,
    LlmMessageType,
    llm_generate,
    llm_generate_batch,
    llm_generate_batch_typed,
    llm_generate_typed,
)
from east_py_llm._gguf import GgufFile
from east_py_llm._grammar import JsonSchemaPrefixValidator, ParseState
from east_py_llm._model import _ARCHES, GgufCausalLM
from east_py_llm._tokenizer import _PRE_TOKENIZERS, GgufTokenizer, _split_rules, split_text
from tiny_model import write_tiny_model

PIECES: dict[str, list[list[str]]] = json.loads(
    (Path(__file__).parent / "fixtures" / "llama_cpp_pieces.json").read_text(encoding="utf-8")
)


def load(path: Path) -> GgufCausalLM:
    return GgufCausalLM(str(path), torch.device("cpu"), torch.float32)


def tokenizer(path: Path) -> GgufTokenizer:
    gf = GgufFile(path=path)
    try:
        return GgufTokenizer(gf)
    finally:
        gf.close()


# ============================================================================
# A text's pieces, and a vocabulary's tokens
# ============================================================================


@pytest.mark.parametrize("rule", list(_split_rules()))
def test_a_text_is_cut_where_llama_cpp_cuts_it(rule: str) -> None:
    for pieces in PIECES[rule]:
        assert split_text("".join(pieces), rule) == pieces


def test_every_rule_has_its_texts_and_every_name_its_rule() -> None:
    assert set(PIECES) == set(_split_rules()) == {pre.rule for pre in _PRE_TOKENIZERS.values()}
    # The rules differ on these texts, each from each: one in another's place fails above
    assert len({json.dumps(texts) for texts in PIECES.values()}) == len(PIECES)


def test_a_piece_that_is_a_token_is_not_merged_where_the_rule_says_so(tmp_path: Path) -> None:
    """``hello`` is in the vocabulary, and no merge makes it."""
    for pre, whole in (("gpt-4o", False), ("inkling2", True), ("llama-bpe", True), ("smaug-bpe", False)):
        tok = tokenizer(write_tiny_model(tmp_path / f"{pre}.gguf", vocabulary=["he", "hello"], merges=["h e"], header={"tokenizer.ggml.pre": pre}))
        assert [tok.tokens[i] for i in tok.encode("hello", add_bos=False)] == (["hello"] if whole else ["he", "l", "l", "o"])


def test_a_text_opens_with_the_start_token_where_the_vocabulary_has_it_so(tmp_path: Path) -> None:
    for pre, added in (("llama-bpe", True), ("qwen2", False), ("inkling2", False)):
        silent = tokenizer(write_tiny_model(tmp_path / "a.gguf", header={"tokenizer.ggml.pre": pre}))
        assert silent.encode("a") == ([silent.bos_id] if added else []) + silent.encode("a", add_bos=False)
        told = tokenizer(
            write_tiny_model(tmp_path / "b.gguf", header={"tokenizer.ggml.pre": pre, "tokenizer.ggml.add_bos_token": not added})
        )
        assert told.add_bos is not added


def test_every_token_that_ends_a_reply_ends_it(tmp_path: Path) -> None:
    """By the header's word, or by its text as llama.cpp has it, whatever type the vocabulary gives it."""
    tok = tokenizer(
        write_tiny_model(tmp_path / "ends.gguf", vocabulary=["<|end_of_text|>", "zz", "yy"], header={"tokenizer.ggml.eom_token_id": 257})
    )
    assert {tok.tokens[i] for i in tok.eos_ids} == {"<|eos|>", "<|im_end|>", "<|end_of_text|>", "zz"}
    assert tok.piece_bytes[256] == b""


# ============================================================================
# A model's header and tensors
# ============================================================================

REFUSED: dict[str, tuple[dict[str, Any], str]] = {
    "another vocabulary": ({"header": {"tokenizer.ggml.model": "llama"}}, "has a 'llama' vocabulary (tokenizer.ggml.model)"),
    "another splitting rule": ({"header": {"tokenizer.ggml.pre": "tekken"}}, "tokenizer.ggml.pre is 'tekken'"),
    "no splitting rule": ({"header": {"tokenizer.ggml.pre": None}}, "tokenizer.ggml.pre is ''"),
    "another tokenizer header": ({"header": {"tokenizer.ggml.suppress_tokens": [3]}}, "tokenizer.ggml.suppress_tokens"),
    "no end token": ({"header": {"tokenizer.ggml.eos_token_id": None}}, "it has no tokenizer.ggml.eos_token_id"),
    "another architecture": ({"arch": "gemma2"}, "an architecture the engine does not have: 'gemma2'"),
    "an adapter": ({"header": {"general.type": "adapter"}}, "general.type is 'adapter'"),
    "a part of a model": ({"header": {"split.count": 3}}, "one of 3 files (split.count)"),
    "another header": ({"header": {"llama.expert_count": 8}}, "does not know: llama.expert_count"),
    "another architecture's header": ({"header": {"llama.logit_scale": 0.5}}, "does not know: llama.logit_scale"),
    "a header for each layer": ({"header": {"llama.attention.head_count_kv": [2, 1]}}, "has a llama.attention.head_count_kv for each layer"),
    "no epsilon": ({"header": {"llama.attention.layer_norm_rms_epsilon": None}}, "has no llama.attention.layer_norm_rms_epsilon"),
    "a factor alone": ({"header": {"llama.rope.scaling.factor": 4.0}}, "llama.rope.scaling.type is 'linear', with a factor of 4"),
    "a linear scale": (
        {"header": {"llama.rope.scaling.type": "linear", "llama.rope.scaling.factor": 2.0}},
        "llama.rope.scaling.type is 'linear', with a factor of 2",
    ),
    "yarn": (
        {
            "arch": "qwen3",
            "header": {
                "qwen3.rope.scaling.type": "yarn",
                "qwen3.rope.scaling.factor": 4.0,
                "qwen3.rope.scaling.original_context_length": 128,
            },
        },
        "qwen3.rope.scaling.type is 'yarn', with a factor of 4",
    ),
    "positions on part of a head": ({"header": {"llama.rope.dimension_count": 4}}, "a llama.rope.dimension_count of 4, where the engine runs it with 8"),
    "values of another size": ({"header": {"llama.attention.value_length": 16}}, "a llama.attention.value_length of 16"),
    "another vocabulary's size": ({"header": {"llama.vocab_size": 9}}, "a llama.vocab_size of 9"),
    "another width": ({"header": {"llama.feed_forward_length": 64}}, "has blk.0.ffn_up.weight of shape (48, 32), where its header says (64, 32)"),
    "a window's pattern cut short": (
        {"arch": "muse-glimmer", "header": {"muse-glimmer.attention.sliding_window_pattern": [True]}},
        "attention.sliding_window_pattern of 1 layers, and 2 layers",
    ),
    "a tensor of another architecture": ({"tensors": {"blk.0.attn_gate.weight": np.ones((32, 32))}}, "does not know of 'llama': blk.0.attn_gate.weight"),
    "position factors of another architecture": (
        {"arch": "qwen2", "tensors": {"rope_freqs.weight": np.ones(4)}},
        "does not know of 'qwen2': rope_freqs.weight",
    ),
    "a tensor missing": ({"arch": "qwen3", "tensors": {"blk.1.attn_q_norm.weight": None}}, "has no tensor blk.1.attn_q_norm.weight"),
}


@pytest.mark.parametrize("what", list(REFUSED))
def test_a_model_with_what_the_engine_does_not_know_is_refused_by_its_name(tmp_path: Path, what: str) -> None:
    changes, said = REFUSED[what]
    path = write_tiny_model(tmp_path / "odd.gguf", **changes)
    with pytest.raises(RuntimeError, match=re.escape(said)) as refused:
        load(path)
    assert str(path) in str(refused.value)
    assert "The C runtime (east-c-llm) may run it" in str(refused.value)


def test_what_published_files_say_beside_the_model_is_no_reason_to_refuse_it(tmp_path: Path) -> None:
    plain = load(write_tiny_model(tmp_path / "plain.gguf"))
    told = load(
        write_tiny_model(
            tmp_path / "told.gguf",
            header={
                "general.type": "model",
                "general.sampling.top_k": 20,
                "quantize.imatrix.entries_count": 224,
                "llama.vocab_size": 260,
                "llama.rope.scaling.type": "none",
                "llama.rope.scaling.factor": 8.0,
                "tokenizer.chat_template": "{{ messages }}",
                "tokenizer.ggml.padding_token_id": 0,
                "tokenizer.ggml.add_eos_token": False,
                "tokenizer.ggml.add_space_prefix": False,
            },
        )
    )
    ids = list(range(40, 60))
    scores = [lm.completion_token_logprobs(ids, 1, None, 1.0, False) for lm in (plain, told)]
    assert torch.equal(*scores)


def test_a_matrix_whose_shape_is_filled_up_to_four_is_a_matrix(tmp_path: Path) -> None:
    embedding = np.random.default_rng(3).normal(size=(260, 32))
    plain, filled = (
        load(write_tiny_model(tmp_path / f"{name}.gguf", tensors={"token_embd.weight": weights}))
        for name, weights in (("plain", embedding), ("filled", embedding[None, None]))
    )
    ids = list(range(40, 60))
    assert torch.equal(*(lm.completion_token_logprobs(ids, 1, None, 1.0, False) for lm in (plain, filled)))


@pytest.mark.parametrize("arch", list(_ARCHES))
def test_a_reply_is_the_likeliest_tokens_a_score_of_it_gives(tmp_path: Path, arch: str) -> None:
    """A reply is written over buffers of its own, a token at a time, and a score reads it all at once."""
    lm = load(write_tiny_model(tmp_path / "tiny.gguf", arch))
    lm.tokenizer.eos_ids.clear()
    prompt = list(b"What is seen")
    reply, _, _ = lm.generate_tokens(
        prompt, max_tokens=24, temperature=0.0, top_p=1.0, top_k=0, min_p=0.0, repeat_penalty=1.0, seed=1, stop_strings=[]
    )
    assert len(reply) == 24
    with torch.no_grad():
        hidden, _ = lm.forward_hidden(torch.tensor([prompt + reply]))
        likeliest = lm.project_logits(hidden[0]).argmax(dim=-1).tolist()
    assert likeliest[len(prompt) - 1 : -1] == reply


# ============================================================================
# A schema given in place of a type's own
# ============================================================================

UNHELD: dict[str, tuple[dict[str, Any], str]] = {
    "maximum": ({"type": "integer", "maximum": 5}, "'maximum' at #,"),
    "minimum in a field": ({"type": "object", "properties": {"n": {"type": "number", "minimum": 0}}}, "'minimum' at #/properties/n,"),
    "maxLength in a list": ({"type": "array", "items": {"type": "string", "maxLength": 3}}, "'maxLength' at #/items,"),
    "allOf": ({"allOf": [{"type": "string"}]}, "'allOf' at #,"),
    "not": ({"type": "string", "not": {"const": "a"}}, "'not' at #,"),
    "nullable": ({"type": "string", "nullable": True}, "'nullable' at #,"),
    "a pattern": ({"type": "string", "pattern": "^a+$"}, "'pattern' of \"^a+$\" at #,"),
    "a format": ({"type": "string", "format": "email"}, "'format' of \"email\" at #,"),
    "a type there is none of": ({"type": "any"}, "'type' of \"any\" at #,"),
    "fields of no type": ({"properties": {"a": {"type": "null"}}}, "'properties' without the 'type' it is of at #,"),
    "a type beside a choice": ({"type": "object", "oneOf": [{"type": "object"}]}, "'type' beside 'oneOf' at #,"),
    "two choices": ({"oneOf": [{"type": "null"}], "anyOf": [{"type": "null"}]}, "'anyOf' beside 'oneOf' at #,"),
    "in a choice": ({"anyOf": [{"type": "null"}, {"type": "integer", "multipleOf": 2}]}, "'multipleOf' at #/anyOf/1,"),
    "a type beside a reference": (
        {"$ref": "#/$defs/a", "type": "string", "$defs": {"a": {"type": "string"}}},
        "'type' beside '$ref' at #,",
    ),
    "in a definition": (
        {"type": "array", "items": {"$ref": "#/$defs/a"}, "$defs": {"a": {"type": "integer", "minimum": 1}}},
        "'minimum' at #/$defs/a,",
    ),
    "a reference to nothing": ({"$ref": "#/$defs/b"}, "'$ref' to '#/$defs/b', which is not one of its $defs, at #,"),
    "a reference to a file": ({"$ref": "other.json"}, "'$ref' to 'other.json', which is not one of its $defs, at #,"),
    "a reference to itself": ({"$ref": "#"}, "'$ref' to '#', which is not one of its $defs, at #,"),
    "a constant of another type": ({"type": "string", "enum": ["a", None]}, "'enum' with null, which is not of its 'type', at #,"),
    "true for a number": ({"type": "integer", "const": True}, "'const' with true, which is not of its 'type', at #,"),
    "no members": ({"enum": []}, "'enum' of no values at #,"),
    "no items": ({"type": "array", "prefixItems": [{"type": "null"}], "items": False}, "false for a schema at #/items,"),
}


@pytest.mark.parametrize("what", list(UNHELD))
def test_a_schema_that_says_what_is_not_held_is_refused_by_the_keyword(what: str) -> None:
    schema, said = UNHELD[what]
    with pytest.raises(ValueError, match="which the Python engine does not hold an answer to") as refused:
        JsonSchemaPrefixValidator(schema)
    assert str(refused.value).startswith(said)


def test_a_schema_of_what_is_held_is_taken_and_holds() -> None:
    schema = {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://example.com/order",
        "title": "Order",
        "type": "object",
        "properties": {
            "kind": {"type": ["string", "null"], "enum": ["a", None], "description": "What it is"},
            "size": {"$ref": "#/definitions/size"},
            "tags": {"type": "array", "prefixItems": [{"type": "boolean"}], "items": True, "minItems": 1, "maxItems": 2},
            "at": {"type": "string", "format": "date-time"},
        },
        "required": ["kind"],
        "additionalProperties": {"anyOf": [{"type": "integer"}, {"const": "x"}]},
        "definitions": {"size": {"oneOf": [{"type": "number"}, {"$ref": "#"}]}},
    }
    held = JsonSchemaPrefixValidator(schema)
    assert held.check('{"kind":null,"size":{"kind":"a","size":1.5},"tags":[true,"y"],"n":4}') == ParseState.COMPLETE
    for wrong in ('{"kind":"b', '{"size":true', '{"tags":[1', '{"tags":[]', '{"tags":[true,1,', '{"at":"x', '{"n":"y'):
        assert held.check(wrong) == ParseState.INVALID, wrong


def test_a_schema_is_refused_before_a_model_is_looked_for() -> None:
    model = struct(
        {"id": "none", "gguf_path": "/no/such/model.gguf", "sha256": none, "chat_protocol": variant("raw", None)},
        LlmBaseModelRefType,
    )
    config = struct(
        {
            "device": variant("cpu", None),
            "n_gpu_layers": none,
            "n_ctx": 64,
            "n_batch": 64,
            "n_threads": none,
            "max_tokens": 4,
            "temperature": 0.0,
            "top_p": 1.0,
            "top_k": 0,
            "min_p": 0.0,
            "repeat_penalty": 1.0,
            "seed": 1,
            "reasoning_effort": none,
            "lora_scale": 1.0,
            "stop": array(StringType, []),
            "grammar_override": some('{"type":"integer","maximum":5}'),
        },
        LlmInferConfigType,
    )
    messages = array(LlmMessageType, [variant("user", "How many?")])
    for name, call, given in (
        ("llm_generate", llm_generate, messages),
        ("llm_generate_batch", llm_generate_batch, [messages]),
        ("llm_generate_typed", llm_generate_typed(None, IntegerType), messages),
        ("llm_generate_batch_typed", llm_generate_batch_typed(None, IntegerType), [messages]),
    ):
        with pytest.raises(RuntimeError) as refused:
            call(model, none, given, config)
        assert str(refused.value) == (
            f"{name}: grammar_override has 'maximum' at #, which the Python engine does not hold an answer to. "
            "The C runtime (east-c-llm) may"
        )
