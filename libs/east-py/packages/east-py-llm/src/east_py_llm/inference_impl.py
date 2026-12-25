#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Platform function implementations for inference (mirrored in ``east-c-llm``).

Provides ``llm_info``, ``llm_generate``, ``llm_generate_typed``,
``llm_generate_batch``, ``llm_generate_batch_typed``, and ``llm_score_logprobs``.
"""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Callable
from typing import TYPE_CHECKING, Any, cast

import numpy as np
from east import coerce_to, none, some
from east.runtime.platform import (
    generic_platform_function,
    platform_function,
    platform_functions,
)
from east.types.types import ArrayType, EastType, FloatType, OptionType, StringType
from east.types.values import EastArray, EastStruct, EastVariant

from east_py_llm._gguf import GgufFile
from east_py_llm._grammar import (
    JsonSchemaPrefixValidator,
    decode_east_json_strict,
    schema_for_east_type,
)
from east_py_llm._runtime import (
    get_cached_model,
    load_optional_lora,
    make_usage,
    mk_array,
    mk_struct,
    parse_json_schema_override,
    parse_messages,
    parse_reasoning_effort,
    resolve_gguf_path,
    stop_strings_for_protocol,
    torch_threads,
)
from east_py_llm._tokenizer import (
    ChatMessage,
    format_chat_segments,
    opens_reasoning,
    split_atem_output,
)
from east_py_llm.types import (
    LlmBaseModelRefType,
    LlmInferConfigType,
    LlmMessageType,
    LlmModelBlobType,
    LlmModelInfoType,
    LlmTextResponseType,
    _check_llm_support,
    llm_typed_response_type,
)

if TYPE_CHECKING:
    from east_py_llm._model import GgufCausalLM, _LoraParam


def _longest_common_prefix(seqs: list[list[int]]) -> int:
    if len(seqs) < 2:
        return 0
    first = seqs[0]
    limit = min(len(s) for s in seqs)
    k = 0
    while k < limit:
        tok = first[k]
        if all(s[k] == tok for s in seqs[1:]):
            k += 1
        else:
            break
    return k


def _choose_seq_batch_size(lm: GgufCausalLM, max_prompt_len: int, max_tokens: int) -> int:
    """Compute a safe concurrent sequence batch size from KV-cache footprint."""
    if lm.device.type != "cuda":
        return 8
    import torch

    capacity = max(1, max_prompt_len + max(0, max_tokens) + 1)
    dtype_bytes = torch.empty((), dtype=lm.compute_dtype).element_size()
    bytes_per_seq = 2 * lm.n_layers * lm.n_kv_heads * capacity * lm.head_dim * dtype_bytes
    try:
        free_bytes, _total_bytes = torch.cuda.mem_get_info(lm.device)
    except Exception:
        free_bytes = 8 * (1024**3)
    # Keep generous headroom for activations and prefill intermediates
    budget = max(bytes_per_seq, int(free_bytes * 0.35))
    return max(1, min(32, budget // max(1, bytes_per_seq)))


def _encode_prompt(
    lm: GgufCausalLM, messages: list[ChatMessage], protocol: str, config: EastStruct, fn: str, what: str
) -> list[int]:
    """The prompt's tokens, refused where ``n_ctx`` does not hold them and ``max_tokens`` more."""
    segs = format_chat_segments(
        messages, protocol, parse_reasoning_effort(config["reasoning_effort"]), add_generation_prompt=True
    )
    ids = lm.tokenizer.encode_segments(segs, add_bos=True)
    n_ctx, max_tokens = int(config["n_ctx"]), max(0, int(config["max_tokens"]))
    if n_ctx > 0 and len(ids) + max_tokens > n_ctx:
        raise RuntimeError(
            f"{fn}: {what} is {len(ids)} tokens, which with max_tokens={max_tokens} is over n_ctx={n_ctx} "
            "(raise config.n_ctx, lower config.max_tokens or shorten the conversation)"
        )
    return ids


def _run_one_generate(
    fn: str,
    lm: GgufCausalLM,
    dev_label: str,
    protocol: str,
    loras: dict[str, _LoraParam] | None,
    default_scale: float,
    messages: list[ChatMessage],
    config: EastStruct,
    grammar: JsonSchemaPrefixValidator | None = None,
) -> tuple[str, str | None, str, str, EastStruct]:
    t0 = time.perf_counter()
    prompt_ids = _encode_prompt(lm, messages, protocol, config, fn, "the prompt")
    reasons = opens_reasoning(protocol, parse_reasoning_effort(config["reasoning_effort"]))

    lora_scale = float(config["lora_scale"]) * default_scale
    stop_strings = stop_strings_for_protocol([str(s) for s in config["stop"]], protocol)

    lazy_trigger = "to=user<|message|>" if (grammar is not None and reasons) else None

    gen_ids, raw_out, finish = lm.generate_tokens(
        prompt_ids,
        max_tokens=int(config["max_tokens"]),
        temperature=float(config["temperature"]),
        top_p=float(config["top_p"]),
        top_k=int(config["top_k"]),
        min_p=float(config["min_p"]),
        repeat_penalty=float(config["repeat_penalty"]),
        seed=int(config["seed"]),
        stop_strings=stop_strings,
        loras=loras,
        lora_scale=lora_scale,
        grammar=grammar,
        lazy_grammar_trigger=lazy_trigger,
    )
    elapsed = max(1e-6, time.perf_counter() - t0)
    reasoning, answer = split_atem_output(raw_out, protocol, reasoning_opened=reasons)
    r_tokens = (
        len(lm.tokenizer.encode(reasoning, add_bos=False, parse_special=False)) if reasoning else 0
    )
    usage = make_usage(len(prompt_ids), r_tokens, len(gen_ids), elapsed, dev_label)
    return answer, reasoning, raw_out, finish, usage


def _run_batch_generate(
    fn: str,
    lm: GgufCausalLM,
    dev_label: str,
    protocol: str,
    loras: dict[str, _LoraParam] | None,
    default_scale: float,
    message_lists: list[list[ChatMessage]],
    config: EastStruct,
    grammar: JsonSchemaPrefixValidator | None = None,
) -> list[tuple[str, str | None, str, str, EastStruct]]:
    n_items = len(message_lists)
    if n_items == 0:
        return []
    if n_items == 1:
        return [
            _run_one_generate(
                fn, lm, dev_label, protocol, loras, default_scale, message_lists[0], config, grammar
            )
        ]

    reasons = opens_reasoning(protocol, parse_reasoning_effort(config["reasoning_effort"]))
    max_tokens = int(config["max_tokens"])
    temperature = float(config["temperature"])
    top_p = float(config["top_p"])
    top_k = int(config["top_k"])
    min_p = float(config["min_p"])
    repeat_penalty = float(config["repeat_penalty"])
    seed = int(config["seed"])
    lora_scale = float(config["lora_scale"]) * default_scale
    stop_strings = stop_strings_for_protocol([str(s) for s in config["stop"]], protocol)
    lazy_trigger = "to=user<|message|>" if (grammar is not None and reasons) else None

    prompt_ids_all = [
        _encode_prompt(lm, msgs, protocol, config, fn, f"prompt {at} of the batch")
        for at, msgs in enumerate(message_lists)
    ]

    max_prompt_len = max(len(p) for p in prompt_ids_all)
    seq_bs = _choose_seq_batch_size(lm, max_prompt_len, max_tokens)
    verbose = os.environ.get("EAST_LLM_VERBOSE") == "1"

    # Cluster prompts by shared prefix + length so every chunk maximizes prefix KV reuse
    # and minimizes left-padding gaps, while returning outputs in the caller's exact order!
    order = sorted(
        range(n_items),
        key=lambda idx: (tuple(prompt_ids_all[idx][:256]), len(prompt_ids_all[idx]), idx),
    )
    out: list[tuple[str, str | None, str, str, EastStruct] | None] = [None] * n_items
    cached_prefix_ids: list[int] | None = None
    cached_prefix_kv: list[tuple[Any, Any]] | None = None
    cached_prefix_last_h: Any | None = None
    total_gen_tokens = 0
    t_all = time.perf_counter()

    for start in range(0, n_items, seq_bs):
        end = min(start + seq_bs, n_items)
        chunk_orig_indices = order[start:end]
        chunk_ids = [prompt_ids_all[i] for i in chunk_orig_indices]
        t0 = time.perf_counter()

        lcp = _longest_common_prefix(chunk_ids)
        prefix_kv = None
        prefix_last_h = None
        shared_len = 0
        if lcp >= 32:
            prefix_seq = chunk_ids[0][:lcp]
            if cached_prefix_ids != prefix_seq:
                cached_prefix_kv, cached_prefix_last_h = lm.prefill_prefix(
                    prefix_seq, loras=loras, lora_scale=lora_scale
                )
                cached_prefix_ids = prefix_seq
            prefix_kv = cached_prefix_kv
            prefix_last_h = cached_prefix_last_h
            shared_len = lcp

        chunk_res = lm.generate_batch_tokens(
            chunk_ids,
            max_tokens=max_tokens,
            temperature=temperature,
            top_p=top_p,
            top_k=top_k,
            min_p=min_p,
            repeat_penalty=repeat_penalty,
            seeds=[seed] * len(chunk_ids),
            stop_strings=stop_strings,
            loras=loras,
            lora_scale=lora_scale,
            grammar=grammar,
            lazy_grammar_trigger=lazy_trigger,
            shared_prefix_len=shared_len,
            shared_prefix_kv=prefix_kv,
            shared_prefix_last_hidden=prefix_last_h,
        )
        elapsed = max(1e-6, time.perf_counter() - t0)
        per_item_elapsed = elapsed / float(len(chunk_ids))

        chunk_toks = 0
        for orig_i, pids, (gen_ids, raw_out, finish) in zip(
            chunk_orig_indices, chunk_ids, chunk_res, strict=True
        ):
            chunk_toks += len(gen_ids)
            reasoning, answer = split_atem_output(raw_out, protocol, reasoning_opened=reasons)
            r_tokens = (
                len(lm.tokenizer.encode(reasoning, add_bos=False, parse_special=False))
                if reasoning
                else 0
            )
            usage = make_usage(len(pids), r_tokens, len(gen_ids), per_item_elapsed, dev_label)
            out[orig_i] = (answer, reasoning, raw_out, finish, usage)
        total_gen_tokens += chunk_toks
        if verbose:
            dt_all = max(1e-6, time.perf_counter() - t_all)
            print(
                f"[llm_batch] {end}/{n_items} done | chunk_bs={len(chunk_ids)} "
                f"lcp={shared_len} chunk_tps={chunk_toks / elapsed:.1f} "
                f"agg_tps={total_gen_tokens / dt_all:.1f} elapsed={dt_all:.1f}s",
                file=sys.stderr,
                flush=True,
            )

    return [item for item in out if item is not None]


# ============================================================================
# 1. llm_info
# ============================================================================


@platform_function(name="llm_info", inputs=[LlmBaseModelRefType], output=LlmModelInfoType)
def llm_info(model: EastStruct) -> EastStruct:
    """Inspect a GGUF model's architecture metadata and available runner backends."""
    _check_llm_support()
    import torch

    path = resolve_gguf_path(model, "llm_info")
    gf = GgufFile(path=path)
    try:
        arch = gf.architecture
        kv = gf.kv
        ctx_len = int(kv.get(f"{arch}.context_length", kv.get("llama.context_length", 2048)))
        raw_toks = kv.get("tokenizer.ggml.tokens")
        vocab_size = len(raw_toks) if isinstance(raw_toks, list) else 0
        param_count = gf.param_count
    finally:
        gf.close()

    has_cuda = bool(torch.cuda.is_available())
    backends = ["CUDA0", "CPU"] if has_cuda else ["CPU"]
    return mk_struct(
        {
            "id": str(model["id"]),
            "architecture": arch,
            "param_count": int(param_count),
            "context_length": int(ctx_len),
            "vocab_size": int(vocab_size),
            "has_cuda": has_cuda,
            "active_backends": mk_array(StringType, backends),
        },
        LlmModelInfoType,
    )


# ============================================================================
# 2. llm_generate & 3. llm_generate_typed<T>
# ============================================================================


@platform_function(
    name="llm_generate",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(LlmMessageType),
        LlmInferConfigType,
    ],
    output=LlmTextResponseType,
)
def llm_generate(
    model: EastStruct,
    adapter: EastVariant,
    messages: EastArray,
    config: EastStruct,
) -> EastStruct:
    """Generate an unconstrained text completion."""
    _check_llm_support()

    with torch_threads(config):
        lm, dev_label = get_cached_model(model, config["device"], "llm_generate")
        loras, default_scale = load_optional_lora(lm, model, adapter, "llm_generate")
        protocol = str(model["chat_protocol"].type)
        grammar = parse_json_schema_override(
            config["grammar_override"].unwrap_or(None), "grammar_override", "llm_generate"
        )

        text, reasoning, raw_out, finish, usage = _run_one_generate(
            "llm_generate",
            lm,
            dev_label,
            protocol,
            loras,
            default_scale,
            parse_messages(messages),
            config,
            grammar,
        )
    return mk_struct(
        {
            "text": text,
            "reasoning": some(reasoning) if reasoning is not None else none,
            "raw_output": raw_out,
            "finish_reason": finish,
            "usage": usage,
        },
        LlmTextResponseType,
    )


@generic_platform_function(
    type_parameters=["T"],
    name="llm_generate_typed",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(LlmMessageType),
        LlmInferConfigType,
    ],
    output=llm_typed_response_type("T"),
)
def llm_generate_typed(
    _platform_list: Any, T: EastType  # noqa: N803
) -> Callable[[EastStruct, EastVariant, EastArray, EastStruct], EastStruct]:
    """Generate a JSON-Schema-constrained completion decoded strictly into ``Option<T>``."""
    resp_type = llm_typed_response_type(T)

    def _impl(
        model: EastStruct,
        adapter: EastVariant,
        messages: EastArray,
        config: EastStruct,
    ) -> EastStruct:
        _check_llm_support()

        with torch_threads(config):
            lm, dev_label = get_cached_model(model, config["device"], "llm_generate_typed")
            loras, default_scale = load_optional_lora(lm, model, adapter, "llm_generate_typed")
            protocol = str(model["chat_protocol"].type)
            override = config["grammar_override"].unwrap_or(None)
            schema = schema_for_east_type(T, None if override is None else str(override))
            grammar = JsonSchemaPrefixValidator(schema)

            raw_json, reasoning, _raw_out, finish, usage = _run_one_generate(
                "llm_generate_typed",
                lm,
                dev_label,
                protocol,
                loras,
                default_scale,
                parse_messages(messages),
                config,
                grammar,
            )
        ok, decoded, err_msg, err_ptr = decode_east_json_strict(T, raw_json)
        return mk_struct(
            {
                "value": some(decoded) if ok else none,
                "parse_error": none if ok else some(str(err_msg or "parse error")),
                "parse_pointer": none if ok else some(str(err_ptr or "")),
                "raw_json": raw_json,
                "reasoning": some(reasoning) if reasoning is not None else none,
                "finish_reason": finish,
                "usage": usage,
            },
            resp_type,
        )

    return _impl


# ============================================================================
# 4. llm_generate_batch & 5. llm_generate_batch_typed<T>
# ============================================================================


@platform_function(
    name="llm_generate_batch",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(ArrayType(LlmMessageType)),
        LlmInferConfigType,
    ],
    output=ArrayType(LlmTextResponseType),
)
def llm_generate_batch(
    model: EastStruct,
    adapter: EastVariant,
    batches: EastArray,
    config: EastStruct,
) -> EastArray:
    """Generate unconstrained completions for a batch of conversations."""
    _check_llm_support()

    with torch_threads(config):
        lm, dev_label = get_cached_model(model, config["device"], "llm_generate_batch")
        loras, default_scale = load_optional_lora(lm, model, adapter, "llm_generate_batch")
        protocol = str(model["chat_protocol"].type)
        grammar = parse_json_schema_override(
            config["grammar_override"].unwrap_or(None), "grammar_override", "llm_generate_batch"
        )

        parsed_batches = [parse_messages(msgs) for msgs in batches]
        batch_out = _run_batch_generate(
            "llm_generate_batch",
            lm,
            dev_label,
            protocol,
            loras,
            default_scale,
            parsed_batches,
            config,
            grammar,
        )
    results: list[EastStruct] = []
    for text, reasoning, raw_out, finish, usage in batch_out:
        results.append(
            mk_struct(
                {
                    "text": text,
                    "reasoning": some(reasoning) if reasoning is not None else none,
                    "raw_output": raw_out,
                    "finish_reason": finish,
                    "usage": usage,
                },
                LlmTextResponseType,
            )
        )
    return mk_array(LlmTextResponseType, results)


@generic_platform_function(
    type_parameters=["T"],
    name="llm_generate_batch_typed",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(ArrayType(LlmMessageType)),
        LlmInferConfigType,
    ],
    output=ArrayType(llm_typed_response_type("T")),
)
def llm_generate_batch_typed(
    _platform_list: Any, T: EastType  # noqa: N803
) -> Callable[[EastStruct, EastVariant, EastArray, EastStruct], EastArray]:
    """Generate schema-constrained typed completions for a batch of conversations."""
    resp_type = llm_typed_response_type(T)

    def _impl(
        model: EastStruct,
        adapter: EastVariant,
        batches: EastArray,
        config: EastStruct,
    ) -> EastArray:
        _check_llm_support()

        with torch_threads(config):
            lm, dev_label = get_cached_model(model, config["device"], "llm_generate_batch_typed")
            loras, default_scale = load_optional_lora(
                lm, model, adapter, "llm_generate_batch_typed"
            )
            protocol = str(model["chat_protocol"].type)
            override = config["grammar_override"].unwrap_or(None)
            schema = schema_for_east_type(T, None if override is None else str(override))
            grammar = JsonSchemaPrefixValidator(schema)

            parsed_batches = [parse_messages(msgs) for msgs in batches]
            batch_out = _run_batch_generate(
                "llm_generate_batch_typed",
                lm,
                dev_label,
                protocol,
                loras,
                default_scale,
                parsed_batches,
                config,
                grammar,
            )
        results: list[EastStruct] = []
        for raw_json, reasoning, _raw_out, finish, usage in batch_out:
            ok, decoded, err_msg, err_ptr = decode_east_json_strict(T, raw_json)
            results.append(
                mk_struct(
                    {
                        "value": some(decoded) if ok else none,
                        "parse_error": none if ok else some(str(err_msg or "parse error")),
                        "parse_pointer": none if ok else some(str(err_ptr or "")),
                        "raw_json": raw_json,
                        "reasoning": some(reasoning) if reasoning is not None else none,
                        "finish_reason": finish,
                        "usage": usage,
                    },
                    resp_type,
                )
            )
        return mk_array(resp_type, results)

    return _impl


# ============================================================================
# 6. llm_score_logprobs
# ============================================================================


@platform_function(
    name="llm_score_logprobs",
    inputs=[
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(LlmMessageType),
        LlmInferConfigType,
    ],
    output=ArrayType(FloatType),
)
def llm_score_logprobs(
    model: EastStruct,
    adapter: EastVariant,
    messages: EastArray,
    config: EastStruct,
) -> EastArray:
    """Compute teacher-forced per-token natural log-probabilities for ``messages``."""
    _check_llm_support()
    import torch

    with torch_threads(config):
        lm, _dev_label = get_cached_model(model, config["device"], "llm_score_logprobs")
        loras, default_scale = load_optional_lora(lm, model, adapter, "llm_score_logprobs")
        protocol = str(model["chat_protocol"].type)
        effort = parse_reasoning_effort(config["reasoning_effort"])
        segs = format_chat_segments(
            parse_messages(messages), protocol, effort, add_generation_prompt=False
        )
        ids = lm.tokenizer.encode_segments(segs, add_bos=True)
        if len(ids) < 2:
            return mk_array(FloatType, [])

        n_ctx = int(config["n_ctx"])
        if n_ctx > 0 and len(ids) > n_ctx:
            raise RuntimeError(
                f"llm_score_logprobs: the conversation is {len(ids)} tokens, over n_ctx={n_ctx} "
                "(raise config.n_ctx or shorten the conversation)"
            )

        lora_scale = float(config["lora_scale"]) * default_scale
        with torch.no_grad():
            lp = lm.completion_token_logprobs(
                ids, prompt_len=1, loras=loras, lora_scale=lora_scale, training=False
            )
    arr_f64 = lp.detach().cpu().numpy().astype(np.float64, copy=False)
    return cast(EastArray, coerce_to(arr_f64, ArrayType(FloatType)))


llm_inference_impl = platform_functions(__name__)

__all__ = [
    "llm_generate",
    "llm_generate_batch",
    "llm_generate_batch_typed",
    "llm_generate_typed",
    "llm_inference_impl",
    "llm_info",
    "llm_score_logprobs",
]
