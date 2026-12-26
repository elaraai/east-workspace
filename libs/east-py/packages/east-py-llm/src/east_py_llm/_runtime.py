#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Shared runtime helpers, caches, and validation for inference and fine-tuning."""

from __future__ import annotations

import hashlib
import json
import math
import os
from collections import OrderedDict
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

from east import array, struct, variant
from east.types.types import EastType
from east.types.values import EastArray, EastStruct, EastVariant
from east_py_datascience._common import expect_case, resolve_torch_device

from east_py_llm._gguf import (
    E3LlmAdapter,
    decode_e3llm_blob,
    encode_e3llm_blob,
)
from east_py_llm._grammar import JsonSchemaPrefixValidator, schema_for_east_type
from east_py_llm._tokenizer import ChatMessage
from east_py_llm.types import LlmModelBlobType, LlmUsageType

if TYPE_CHECKING:
    from east_py_llm._model import GgufCausalLM, _LoraParam

# LRU caches for loaded base models, decoded frozen LoRA adapters, and verified file SHA-256 digests
_MODEL_CACHE: OrderedDict[tuple[str, str, str], GgufCausalLM] = OrderedDict()
_LORA_CACHE: OrderedDict[tuple[str, str], dict[str, _LoraParam]] = OrderedDict()
_SHA256_CACHE: OrderedDict[tuple[str, int, int], str] = OrderedDict()
_MODEL_CACHE_MAX = 4
_LORA_CACHE_MAX = 16
_SHA256_CACHE_MAX = 64


def mk_struct(fields: dict[str, Any], typ: EastType) -> EastStruct[Any]:
    return cast(EastStruct[Any], struct(fields, typ))


def mk_variant(tag: str, val: Any, typ: EastType) -> EastVariant[Any]:
    return cast(EastVariant[Any], variant(tag, val, typ))


def mk_array(typ: EastType, items: list[Any]) -> EastArray[Any]:
    return cast(EastArray[Any], array(typ, items))


@contextmanager
def torch_threads(config: EastStruct) -> Iterator[None]:
    """Temporarily apply ``config.n_threads`` (when ``some(n > 0)``) and restore on exit."""
    import torch

    n_threads = config["n_threads"].unwrap_or(None)
    if n_threads is None or int(n_threads) <= 0:
        yield
        return
    prev = torch.get_num_threads()
    req = int(n_threads)
    if req == prev:
        yield
        return
    torch.set_num_threads(req)
    try:
        yield
    finally:
        torch.set_num_threads(prev)


def resolve_gguf_path(model_ref: EastStruct, fn: str) -> Path:
    gguf_str = str(model_ref["gguf_path"]).strip()
    if not gguf_str:
        raise RuntimeError(f"{fn}: model.gguf_path must be non-empty")
    raw = Path(gguf_str)
    if not raw.is_absolute():
        base_dir = os.environ.get("EAST_LLM_MODEL_DIR", "")
        if base_dir:
            cand = Path(base_dir) / raw
            if cand.exists():
                raw = cand
    if not raw.is_file():
        raise RuntimeError(f"{fn}: GGUF model file not found: {raw}")

    canonical = raw.resolve()
    expected_sha = model_ref["sha256"].unwrap_or(None)
    if expected_sha is not None and str(expected_sha).strip():
        st = canonical.stat()
        cache_key = (str(canonical), int(st.st_size), int(st.st_mtime_ns))
        actual = _SHA256_CACHE.get(cache_key)
        if actual is not None:
            _SHA256_CACHE.move_to_end(cache_key)
        else:
            h = hashlib.sha256()
            with open(canonical, "rb") as fp:
                while chunk := fp.read(1 << 20):
                    h.update(chunk)
            actual = h.hexdigest()
            _SHA256_CACHE[cache_key] = actual
            while len(_SHA256_CACHE) > _SHA256_CACHE_MAX:
                _SHA256_CACHE.popitem(last=False)
        if actual.lower() != str(expected_sha).strip().lower():
            raise RuntimeError(
                f"{fn}: SHA-256 mismatch for '{canonical}': expected {expected_sha}, got {actual}"
            )
    return canonical


def validate_adapter_for_model(env: E3LlmAdapter, model_ref: EastStruct, fn: str) -> None:
    """Validate that an ``E3LLM001`` adapter matches the target model's pinned SHA-256."""
    if not env.base_sha256:
        return
    model_sha = model_ref["sha256"].unwrap_or(None)
    if (
        model_sha is not None
        and str(model_sha).strip()
        and env.base_sha256.lower() != str(model_sha).strip().lower()
    ):
        raise RuntimeError(
            f"{fn}: E3LLM001 adapter base_sha256 ({env.base_sha256}) does not match "
            f"model sha256 ({model_sha})"
        )


def get_cached_model(
    model_ref: EastStruct, device_variant: EastVariant, fn: str, *, for_training: bool = False
) -> tuple[GgufCausalLM, str]:
    import torch

    from east_py_llm._model import GgufCausalLM

    path = resolve_gguf_path(model_ref, fn)
    dev, dev_label = resolve_torch_device(device_variant.type, fn)
    dtype = (
        torch.bfloat16
        if (dev.type == "cuda" and torch.cuda.is_bf16_supported())
        else torch.float32
    )
    key = (str(path), str(dev), str(dtype))
    if not for_training and key in _MODEL_CACHE:
        _MODEL_CACHE.move_to_end(key)
        return _MODEL_CACHE[key], dev_label

    lm = GgufCausalLM(str(path), dev, dtype)
    if not for_training:
        _MODEL_CACHE[key] = lm
        while len(_MODEL_CACHE) > _MODEL_CACHE_MAX:
            _MODEL_CACHE.popitem(last=False)
    return lm, dev_label


def load_optional_lora(
    lm: GgufCausalLM,
    model_ref: EastStruct,
    adapter_opt: EastVariant,
    fn: str,
) -> tuple[dict[str, _LoraParam] | None, float]:
    inner = adapter_opt.unwrap_or(None)
    if inner is None:
        return None, 1.0
    blob = expect_case(inner, "llm_lora", fn)
    env = decode_e3llm_blob(blob, fn)
    validate_adapter_for_model(env, model_ref, fn)
    digest = hashlib.sha256(env.gguf_lora_bytes).hexdigest()
    key = (f"{lm.gguf_path}:{lm.device}", digest)
    if key in _LORA_CACHE:
        _LORA_CACHE.move_to_end(key)
        return _LORA_CACHE[key], env.default_lora_scale
    loras = lm.load_frozen_lora(env.gguf_lora_bytes)
    _LORA_CACHE[key] = loras
    while len(_LORA_CACHE) > _LORA_CACHE_MAX:
        _LORA_CACHE.popitem(last=False)
    return loras, env.default_lora_scale


def parse_reasoning_effort(opt: EastVariant) -> str:
    eff = opt.unwrap_or(None)
    return "none" if eff is None else str(eff.type)


def parse_messages(msgs: EastArray) -> list[ChatMessage]:
    out: list[ChatMessage] = []
    for m in msgs:
        role = str(m.type)
        if role == "assistant":
            payload = m.value
            r_opt = payload["reasoning"].unwrap_or(None)
            out.append(
                ChatMessage(
                    role="assistant",
                    content=str(payload["content"]),
                    reasoning=None if r_opt is None else str(r_opt),
                )
            )
        else:
            out.append(ChatMessage(role=role, content=str(m.value), reasoning=None))
    return out


def make_usage(
    prompt_tokens: int,
    reasoning_tokens: int,
    completion_tokens: int,
    elapsed_sec: float,
    device_used: str,
) -> EastStruct:
    latency_ms = elapsed_sec * 1000.0
    tps = (float(completion_tokens) / elapsed_sec) if elapsed_sec > 0.0 else 0.0
    return mk_struct(
        {
            "prompt_tokens": int(prompt_tokens),
            "reasoning_tokens": int(reasoning_tokens),
            "completion_tokens": int(completion_tokens),
            "latency_ms": float(latency_ms),
            "tokens_per_sec": float(tps),
            "device_used": device_used,
        },
        LlmUsageType,
    )


def stop_strings_for_protocol(extra_stops: list[str], protocol: str) -> list[str]:
    stop_strings = list(extra_stops)
    if protocol == "atem" and "<|eot|>" not in stop_strings:
        stop_strings.append("<|eot|>")
    elif protocol == "chatml" and "<|im_end|>" not in stop_strings:
        stop_strings.append("<|im_end|>")
    elif protocol == "llama3" and "<|eot_id|>" not in stop_strings:
        stop_strings.append("<|eot_id|>")
    return stop_strings


def parse_grammar_override(config: EastStruct, fn: str) -> JsonSchemaPrefixValidator | None:
    """What holds an answer to ``config.grammar_override``, refused where the engine would pass some of it over."""
    raw = config["grammar_override"].unwrap_or(None)
    if raw is None or not str(raw).strip():
        return None
    try:
        parsed = json.loads(str(raw))
    except json.JSONDecodeError as err:
        raise RuntimeError(f"{fn}: grammar_override is not valid JSON: {err}") from err
    if not isinstance(parsed, dict):
        raise RuntimeError(f"{fn}: grammar_override must be a JSON Schema object")
    try:
        return JsonSchemaPrefixValidator(parsed)
    except ValueError as err:
        raise RuntimeError(f"{fn}: grammar_override has {err}. The C runtime (east-c-llm) may") from err


def typed_grammar(target: EastType, config: EastStruct, fn: str) -> JsonSchemaPrefixValidator:
    """What holds an answer to an East type, or to ``config.grammar_override`` in its place."""
    return parse_grammar_override(config, fn) or JsonSchemaPrefixValidator(schema_for_east_type(target))


def cosine_lr(
    step: int, total_steps: int, base_lr: float, min_lr: float, warmup_ratio: float
) -> float:
    warmup_steps = max(0, int(round(total_steps * warmup_ratio)))
    if warmup_steps > 0 and step < warmup_steps:
        return base_lr * float(step + 1) / float(warmup_steps)
    denom = max(1, total_steps - warmup_steps)
    progress = min(1.0, max(0.0, float(step - warmup_steps) / float(denom)))
    return min_lr + 0.5 * (base_lr - min_lr) * (1.0 + math.cos(math.pi * progress))


def pack_adapter_blob(
    model: EastStruct,
    protocol: str,
    rank: int,
    alpha: float,
    gguf_bytes: bytes,
    metadata: dict[str, Any],
) -> EastVariant:
    sha_opt = model["sha256"].unwrap_or(None)
    env = E3LlmAdapter(
        base_model_id=str(model["id"]),
        base_sha256="" if sha_opt is None else str(sha_opt),
        chat_protocol=protocol,
        default_lora_scale=1.0,
        lora_rank=rank,
        lora_alpha=alpha,
        gguf_lora_bytes=gguf_bytes,
        metadata_json=json.dumps(metadata, separators=(",", ":")),
    )
    return mk_variant("llm_lora", encode_e3llm_blob(env), LlmModelBlobType)
