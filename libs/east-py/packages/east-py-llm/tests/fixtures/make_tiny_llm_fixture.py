#!/usr/bin/env python3
#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Generate a deterministic ~450 KB GGUF v3 Llama fixture for cross-runner LLM CI tests.

Writes @elaraai/east-llm's ``test/fixtures/tiny_llama.gguf``, which both runtimes replay.

Run from ``libs/east-py/packages/east-py-llm``:
    uv run --package elaraai-east-py-llm python tests/fixtures/make_tiny_llm_fixture.py
"""

from __future__ import annotations

import struct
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


def _pack_str(buf: bytearray, s: str) -> None:
    enc = s.encode("utf-8")
    buf += struct.pack("<Q", len(enc))
    buf += enc


def _align(buf: bytearray, alignment: int = GGUF_DEFAULT_ALIGNMENT) -> None:
    rem = len(buf) % alignment
    if rem != 0:
        buf += b"\x00" * (alignment - rem)


def build_tiny_llama_gguf(out_path: Path, seed: int = 2026) -> None:
    """Write a deterministic 2-layer Llama GGUF v3 file loadable by llama.cpp and PyTorch."""
    rng = np.random.default_rng(seed)

    n_layers = 2
    n_embd = 64
    n_heads = 4
    n_kv_heads = 2
    head_dim = n_embd // n_heads  # 16
    n_ff = 128
    n_ctx = 512

    specials = [
        "<|bos|>",
        "<|eos|>",
        "<|start|>",
        "<|message|>",
        "<|eot|>",
        "<|eom|>",
        "<|im_start|>",
        "<|im_end|>",
    ]
    tokens = [_BYTE_TO_UNI[b] for b in range(256)] + specials
    token_types = [1] * 256 + [3] * len(specials)
    vocab_size = len(tokens)  # 264

    kv: list[tuple[str, int, Any]] = [
        ("general.architecture", GGUF_TYPE_STRING, "llama"),
        ("general.name", GGUF_TYPE_STRING, "tiny-llama-ci"),
        ("general.file_type", GGUF_TYPE_UINT32, 0),
        ("llama.context_length", GGUF_TYPE_UINT32, n_ctx),
        ("llama.embedding_length", GGUF_TYPE_UINT32, n_embd),
        ("llama.block_count", GGUF_TYPE_UINT32, n_layers),
        ("llama.feed_forward_length", GGUF_TYPE_UINT32, n_ff),
        ("llama.attention.head_count", GGUF_TYPE_UINT32, n_heads),
        ("llama.attention.head_count_kv", GGUF_TYPE_UINT32, n_kv_heads),
        ("llama.attention.layer_norm_rms_epsilon", GGUF_TYPE_FLOAT32, 1e-5),
        ("llama.rope.dimension_count", GGUF_TYPE_UINT32, head_dim),
        ("llama.rope.freq_base", GGUF_TYPE_FLOAT32, 10000.0),
        ("llama.vocab_size", GGUF_TYPE_UINT32, vocab_size),
        ("tokenizer.ggml.model", GGUF_TYPE_STRING, "gpt2"),
        ("tokenizer.ggml.pre", GGUF_TYPE_STRING, "default"),
        ("tokenizer.ggml.tokens", GGUF_TYPE_ARRAY, (GGUF_TYPE_STRING, tokens)),
        ("tokenizer.ggml.token_type", GGUF_TYPE_ARRAY, (GGUF_TYPE_INT32, token_types)),
        ("tokenizer.ggml.merges", GGUF_TYPE_ARRAY, (GGUF_TYPE_STRING, [])),
        ("tokenizer.ggml.bos_token_id", GGUF_TYPE_UINT32, 256),
        ("tokenizer.ggml.eos_token_id", GGUF_TYPE_UINT32, 257),
        ("tokenizer.ggml.add_bos_token", GGUF_TYPE_BOOL, True),
        ("tokenizer.ggml.add_eos_token", GGUF_TYPE_BOOL, False),
    ]

    def rand_mat(out_dim: int, in_dim: int, scale: float = 0.08) -> np.ndarray:
        return rng.normal(0.0, scale, size=(out_dim, in_dim)).astype("<f4")

    def ones_vec(dim: int) -> np.ndarray:
        return np.ones((dim,), dtype="<f4")

    # Tensors in row-major shape (out_dim, in_dim); GGUF records reversed ne = (in_dim, out_dim)
    out_head = rand_mat(vocab_size, n_embd, 0.12)
    # Give JSON closing/delimiter tokens slight positive norm alignment so greedy
    # grammar-guided CI tests terminate compactly on both PyTorch and llama.cpp.
    for ch in ('"', "}", "]", ",", ":", "0", "1", "t", "f", "n"):
        out_head[ord(ch)] *= 1.35
    for b in range(32):
        out_head[b] *= 0.25

    tensors: list[tuple[str, np.ndarray]] = [
        ("token_embd.weight", rand_mat(vocab_size, n_embd, 0.12)),
        ("output_norm.weight", ones_vec(n_embd)),
        ("output.weight", out_head),
    ]
    kv_dim = n_kv_heads * head_dim
    for i in range(n_layers):
        tensors.extend(
            [
                (f"blk.{i}.attn_norm.weight", ones_vec(n_embd)),
                (f"blk.{i}.attn_q.weight", rand_mat(n_embd, n_embd)),
                (f"blk.{i}.attn_k.weight", rand_mat(kv_dim, n_embd)),
                (f"blk.{i}.attn_v.weight", rand_mat(kv_dim, n_embd)),
                (f"blk.{i}.attn_output.weight", rand_mat(n_embd, n_embd)),
                (f"blk.{i}.ffn_norm.weight", ones_vec(n_embd)),
                (f"blk.{i}.ffn_gate.weight", rand_mat(n_ff, n_embd)),
                (f"blk.{i}.ffn_up.weight", rand_mat(n_ff, n_embd)),
                (f"blk.{i}.ffn_down.weight", rand_mat(n_embd, n_ff)),
            ]
        )

    header = bytearray()
    header += GGUF_MAGIC
    header += struct.pack("<IQQ", 3, len(tensors), len(kv))

    for k, vtype, val in kv:
        _pack_str(header, k)
        header += struct.pack("<I", vtype)
        if vtype == GGUF_TYPE_STRING:
            _pack_str(header, str(val))
        elif vtype == GGUF_TYPE_UINT32:
            header += struct.pack("<I", int(val))
        elif vtype == GGUF_TYPE_INT32:
            header += struct.pack("<i", int(val))
        elif vtype == GGUF_TYPE_FLOAT32:
            header += struct.pack("<f", float(val))
        elif vtype == GGUF_TYPE_BOOL:
            header += struct.pack("<?", bool(val))
        elif vtype == GGUF_TYPE_ARRAY:
            elem_type, items = val
            header += struct.pack("<IQ", elem_type, len(items))
            for it in items:
                if elem_type == GGUF_TYPE_STRING:
                    _pack_str(header, str(it))
                elif elem_type == GGUF_TYPE_INT32:
                    header += struct.pack("<i", int(it))
                else:
                    raise ValueError(f"Unsupported array elem_type {elem_type}")

    data = bytearray()
    for name, arr in tensors:
        _align(data, GGUF_DEFAULT_ALIGNMENT)
        offset = len(data)
        c_arr = np.ascontiguousarray(arr, dtype="<f4")
        data += c_arr.tobytes()
        dims_gguf = tuple(reversed(c_arr.shape))
        _pack_str(header, name)
        header += struct.pack("<I", len(dims_gguf))
        for d in dims_gguf:
            header += struct.pack("<Q", int(d))
        header += struct.pack("<IQ", GGML_TYPE_F32, offset)

    _align(header, GGUF_DEFAULT_ALIGNMENT)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(bytes(header + data))
    print(f"Wrote {out_path} ({len(header) + len(data):,} bytes, {len(tensors)} tensors)")


if __name__ == "__main__":
    fixtures = Path(__file__).resolve().parents[6] / "libs" / "east-llm" / "packages" / "east-llm" / "test" / "fixtures"
    build_tiny_llama_gguf(fixtures / "tiny_llama.gguf")
