#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""A small GGUF model of random weights, of any architecture the engine has, for the tests to load."""

from __future__ import annotations

import struct
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import numpy as np
from east_py_llm._gguf import (
    GGML_TYPE_F32,
    GGUF_DEFAULT_ALIGNMENT,
    GGUF_MAGIC,
    GGUF_TYPE_ARRAY,
    GGUF_TYPE_BOOL,
    GGUF_TYPE_FLOAT32,
    GGUF_TYPE_INT32,
    GGUF_TYPE_STRING,
    GGUF_TYPE_UINT32,
)
from east_py_llm._tokenizer import _BYTE_TO_UNI

BYTES = [_BYTE_TO_UNI[b] for b in range(256)]


def write_gguf(path: Path, header: Mapping[str, Any], tensors: Mapping[str, np.ndarray]) -> None:
    """Write a GGUF v3 file: each header's type is its value's, and each tensor is F32, in the shape numpy has it."""

    def text(value: str) -> bytes:
        raw = value.encode("utf-8")
        return struct.pack("<Q", len(raw)) + raw

    def typed(value: Any) -> tuple[int, bytes]:
        if isinstance(value, bool):
            return GGUF_TYPE_BOOL, struct.pack("<?", value)
        if isinstance(value, int):
            return GGUF_TYPE_UINT32, struct.pack("<I", value)
        if isinstance(value, float):
            return GGUF_TYPE_FLOAT32, struct.pack("<f", value)
        if isinstance(value, str):
            return GGUF_TYPE_STRING, text(value)
        if value and type(value[0]) is int:
            return GGUF_TYPE_ARRAY, struct.pack(f"<IQ{len(value)}i", GGUF_TYPE_INT32, len(value), *value)
        kind = typed(value[0])[0] if value else GGUF_TYPE_STRING
        return GGUF_TYPE_ARRAY, struct.pack("<IQ", kind, len(value)) + b"".join(typed(item)[1] for item in value)

    def padded(raw: bytes) -> bytes:
        return raw + b"\0" * (-len(raw) % GGUF_DEFAULT_ALIGNMENT)

    head = GGUF_MAGIC + struct.pack("<IQQ", 3, len(tensors), len(header))
    for key, value in header.items():
        kind, raw = typed(value)
        head += text(key) + struct.pack("<I", kind) + raw
    data = b""
    for name, weights in tensors.items():
        dims = weights.shape[::-1]
        head += text(name) + struct.pack(f"<I{len(dims)}QIQ", len(dims), *dims, GGML_TYPE_F32, len(data))
        data += padded(weights.astype("<f4").tobytes())
    path.write_bytes(padded(head) + data)


def write_tiny_model(
    path: Path,
    arch: str = "llama",
    *,
    vocabulary: Sequence[str] = (),
    merges: Sequence[str] = (),
    header: Mapping[str, Any] | None = None,
    tensors: Mapping[str, np.ndarray | None] | None = None,
) -> Path:
    """Write a model of two layers whose vocabulary is every byte, ``vocabulary`` and four control tokens.

    ``header`` and ``tensors`` go over what it has, and ``None`` takes one away.
    """
    rng = np.random.default_rng(2122)
    n_embd, n_ff, n_heads, n_kv, head_dim, n_layers = 32, 48, 4, 2, 8, 2
    control = ["<|bos|>", "<|eos|>", "<|im_start|>", "<|im_end|>"]
    tokens = [*BYTES, *vocabulary, *control]

    def key(name: str) -> str:
        return f"{arch}.{name}"

    head: dict[str, Any] = {
        "general.architecture": arch,
        key("context_length"): 512,
        key("embedding_length"): n_embd,
        key("block_count"): n_layers,
        key("feed_forward_length"): n_ff,
        key("attention.head_count"): n_heads,
        key("attention.head_count_kv"): n_kv,
        key("attention.key_length"): head_dim,
        key("attention.value_length"): head_dim,
        key("attention.layer_norm_rms_epsilon"): 1e-5,
        key("rope.dimension_count"): head_dim,
        key("rope.freq_base"): 10000.0,
        "tokenizer.ggml.model": "gpt2",
        "tokenizer.ggml.pre": "gpt-2",
        "tokenizer.ggml.tokens": tokens,
        "tokenizer.ggml.token_type": [1] * (len(tokens) - len(control)) + [3] * len(control),
        "tokenizer.ggml.merges": list(merges),
        "tokenizer.ggml.bos_token_id": len(tokens) - 4,
        "tokenizer.ggml.eos_token_id": len(tokens) - 3,
    }

    def matrix(rows: int, columns: int) -> np.ndarray:
        return rng.normal(0.0, columns**-0.5, (rows, columns))

    def near_one(size: int) -> np.ndarray:
        return rng.uniform(0.6, 1.4, size)

    weights: dict[str, np.ndarray | None] = {
        "token_embd.weight": rng.normal(0.0, 1.0, (len(tokens), n_embd)),
        "output_norm.weight": near_one(n_embd),
        "output.weight": matrix(len(tokens), n_embd),
    }
    for layer in range(n_layers):
        blk = f"blk.{layer}"
        weights |= {
            f"{blk}.attn_norm.weight": near_one(n_embd),
            f"{blk}.attn_q.weight": matrix(n_heads * head_dim, n_embd),
            f"{blk}.attn_k.weight": matrix(n_kv * head_dim, n_embd),
            f"{blk}.attn_v.weight": matrix(n_kv * head_dim, n_embd),
            f"{blk}.attn_output.weight": matrix(n_embd, n_heads * head_dim),
            f"{blk}.ffn_norm.weight": near_one(n_embd),
            f"{blk}.ffn_gate.weight": matrix(n_ff, n_embd),
            f"{blk}.ffn_up.weight": matrix(n_ff, n_embd),
            f"{blk}.ffn_down.weight": matrix(n_embd, n_ff),
        }
        if arch == "qwen2":
            weights |= {
                f"{blk}.attn_{part}.bias": rng.normal(0.0, 0.3, size * head_dim)
                for part, size in (("q", n_heads), ("k", n_kv), ("v", n_kv))
            }
        if arch in ("qwen3", "muse-glimmer"):
            weights |= {f"{blk}.attn_{part}_norm.weight": near_one(head_dim) for part in "qk"}
        if arch == "muse-glimmer":
            weights |= {
                f"{blk}.attn_gate.weight": matrix(n_heads * head_dim, n_embd),
                f"{blk}.post_attention_norm.weight": near_one(n_embd),
                f"{blk}.post_ffw_norm.weight": near_one(n_embd),
            }
    if arch == "muse-glimmer":
        # A window shorter than the tests' texts, on the first layer alone: the second has no positions
        head |= {
            key("logit_scale"): 0.7,
            key("final_logit_softcapping"): 5.0,
            key("attention.sliding_window"): 8,
            key("attention.sliding_window_pattern"): [True, False],
            key("rope.freq_base_swa"): 500.0,
        }
    head |= header or {}
    weights |= tensors or {}
    write_gguf(
        path,
        {name: value for name, value in head.items() if value is not None},
        {name: value for name, value in weights.items() if value is not None},
    )
    return path
