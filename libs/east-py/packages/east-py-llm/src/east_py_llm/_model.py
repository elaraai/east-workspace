#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Unified PyTorch causal transformer engine over GGUF checkpoints.

Supports Meta Muse Glimmer (``muse-glimmer``: pre-embed RMSNorm, QK-norm,
attention output gate, hybrid SWA-2048/RoPE vs full NoPE, post-attn/post-FFN
RMSNorm ``1e-8``, logit scale + softcap), Llama (``llama``), and Qwen2 / Qwen3
(``qwen2``, ``qwen3``: NeoX RoPE, QKV attention biases, QK-norm on Qwen3). A
model of another architecture, or with a header or a tensor :data:`_ARCHES`
does not name, is refused as it loads, by the name of what it has.

Keeps frozen base weights compact and trains LoRA ``(A, B)`` adapters in-memory
with chunked vocabulary cross-entropy, gradient checkpointing, and switchable
``lora_scale`` (``0.0`` gives exact reference policy log-probs for GRPO KL
without duplicating base weights!).
"""

from __future__ import annotations

import math
import os
import sys
from dataclasses import dataclass

import numpy as np
import torch
import torch.nn.functional as F  # noqa: N812
import torch.utils.checkpoint as torch_ckpt

from east_py_llm._gguf import (
    _GGML_BLOCK_INFO,
    GGML_TYPE_BF16,
    GGML_TYPE_F16,
    GGML_TYPE_F32,
    GGML_TYPE_Q4_0,
    GGML_TYPE_Q4_K,
    GGML_TYPE_Q6_K,
    GGML_TYPE_Q8_0,
    GgufFile,
    GgufTensorInfo,
    read_gguf_lora,
    refusal,
    write_gguf_lora,
)
from east_py_llm._grammar import JsonSchemaPrefixValidator, ParseState
from east_py_llm._tokenizer import GgufTokenizer, decode_utf8_drop_incomplete_tail
from east_py_llm._triton_q4k import (
    _triton_q4k_gemm_coalesced_2d,
    pack_q4k_coalesced,
    triton_q4k_available,
    triton_q4k_dequant,
    triton_q4k_dequant_coalesced_t,
    triton_q4k_linear_coalesced,
)

os.environ.setdefault("TRITON_DEFAULT_FP_FUSION", "1")

# Canonical mapping between HF/LoRA target module names and GGUF layer suffixes
TARGET_MODULE_TO_GGUF: dict[str, str] = {
    "q_proj": "attn_q.weight",
    "k_proj": "attn_k.weight",
    "v_proj": "attn_v.weight",
    "o_proj": "attn_output.weight",
    "attn_gate": "attn_gate.weight",
    "gate_proj": "ffn_gate.weight",
    "up_proj": "ffn_up.weight",
    "down_proj": "ffn_down.weight",
}


def _rms_norm(x: torch.Tensor, weight: torch.Tensor | None, eps: float) -> torch.Tensor:
    xf = x.float()
    normed = xf * torch.rsqrt(xf.pow(2).mean(dim=-1, keepdim=True) + eps)
    if weight is not None:
        normed = normed * weight.float()
    return normed.to(x.dtype)


@dataclass(frozen=True)
class _Arch:
    """What a model of one architecture has beyond what every one here has."""

    neox_rope: bool = False
    # Headers under the architecture's name: those it must have, and those it may
    needs_keys: frozenset[str] = frozenset()
    may_have_keys: frozenset[str] = frozenset()
    # Tensors of each layer
    needs: frozenset[str] = frozenset()
    may_have: frozenset[str] = frozenset()


_QKV_BIAS = frozenset({"attn_q.bias", "attn_k.bias", "attn_v.bias"})
_QK_NORM = frozenset({"attn_q_norm.weight", "attn_k_norm.weight"})

# Each is held to llama.cpp's log-probabilities by tests/test_llm_interchange.py
_ARCHES: dict[str, _Arch] = {
    "llama": _Arch(
        may_have=_QKV_BIAS | {"attn_output.bias", "ffn_gate.bias", "ffn_up.bias", "ffn_down.bias"}
    ),
    "qwen2": _Arch(neox_rope=True, may_have=_QKV_BIAS),
    "qwen3": _Arch(neox_rope=True, needs=_QK_NORM, may_have=_QKV_BIAS),
    "muse-glimmer": _Arch(
        needs_keys=frozenset({"logit_scale", "attention.sliding_window"}),
        may_have_keys=frozenset(
            {"attention.sliding_window_pattern", "final_logit_softcapping", "rope.freq_base_swa"}
        ),
        needs=_QK_NORM | {"attn_gate.weight", "post_attention_norm.weight", "post_ffw_norm.weight"},
    ),
}

_NEEDED_KEYS: frozenset[str] = frozenset(
    {
        *("block_count", "context_length", "embedding_length", "feed_forward_length"),
        *("attention.head_count", "attention.layer_norm_rms_epsilon"),
    }
)
_KNOWN_KEYS: frozenset[str] = _NEEDED_KEYS | {
    *("vocab_size", "attention.head_count_kv", "attention.key_length", "attention.value_length"),
    *("rope.dimension_count", "rope.freq_base", "rope.scaling.type", "rope.scaling.factor"),
}


def _check_header(gf: GgufFile) -> _Arch:
    """The architecture of a model whose header holds nothing this engine would pass over, or an error.

    The tokenizer reads ``tokenizer.*``. What is under ``general.`` or a tool's own name is
    about the file, and llama.cpp runs the model without it as well.
    """
    kv, name = gf.kv, gf.architecture
    arch = _ARCHES.get(name)
    if arch is None:
        raise refusal(gf.path, f"has an architecture the engine does not have: {name!r} (it has {', '.join(_ARCHES)})")
    if kv.get("general.type", "model") != "model":
        raise refusal(gf.path, f"is no model: general.type is {kv['general.type']!r}")
    if int(kv.get("split.count", 1)) > 1:
        raise refusal(gf.path, f"is one of {kv['split.count']} files (split.count), which the engine does not join")
    # As llama.cpp has it: with no type a factor scales, and with the type "none" it does not
    scaling = str(kv.get(f"{name}.rope.scaling.type", "linear"))
    factor = float(kv.get(f"{name}.rope.scaling.factor", 0.0))
    if scaling != "none" and (scaling != "linear" or factor not in (0.0, 1.0)):
        raise refusal(
            gf.path,
            f"scales its positions, which the engine does not: {name}.rope.scaling.type is {scaling!r}, "
            f"with a factor of {factor:g}",
        )
    for key in sorted(_NEEDED_KEYS | arch.needs_keys):
        if f"{name}.{key}" not in kv:
            raise refusal(gf.path, f"has no {name}.{key}")
    for key, value in kv.items():
        part = key.removeprefix(f"{name}.")
        if part == key:
            continue
        if part not in _KNOWN_KEYS | arch.needs_keys | arch.may_have_keys:
            raise refusal(gf.path, f"has a header the engine does not know: {key}")
        if isinstance(value, list) and part != "attention.sliding_window_pattern":
            raise refusal(gf.path, f"has a {key} for each layer, where the engine has one for them all")
    return arch


def _rope_cos_sin(
    positions: torch.Tensor,
    head_dim: int,
    theta: float,
    device: torch.device,
    factors: torch.Tensor | None = None,
) -> tuple[torch.Tensor, torch.Tensor] | None:
    """Precompute ``(cos, sin)`` tables once per forward pass / decode step.

    ``factors`` divide the frequencies one by one: the ``rope_freqs`` of Llama 3.1 and later.
    """
    if theta <= 0.0:
        return None
    half = head_dim // 2
    inv_freq = 1.0 / (
        theta ** (torch.arange(0, half, device=device, dtype=torch.float32) / float(half))
    )
    if factors is not None:
        inv_freq = inv_freq / factors
    if positions.ndim == 1:
        angles = positions.float()[:, None] * inv_freq[None, :]  # [T, half]
        cos = torch.cos(angles)[None, None, :, :]
        sin = torch.sin(angles)[None, None, :, :]
    else:
        angles = positions.float()[:, :, None] * inv_freq[None, None, :]  # [B, T, half]
        cos = torch.cos(angles)[:, None, :, :]
        sin = torch.sin(angles)[:, None, :, :]
    return cos, sin


def _apply_rope_cached(
    x: torch.Tensor,
    cos_sin: tuple[torch.Tensor, torch.Tensor] | None,
    *,
    neox: bool = False,
) -> torch.Tensor:
    """Apply Llama NORM (interleaved pairs) or NeoX (split halves) RoPE using cached ``(cos, sin)``."""
    if cos_sin is None:
        return x
    cos, sin = cos_sin
    xf = x.float()
    if neox:
        half = xf.shape[-1] // 2
        x1 = xf[..., :half]
        x2 = xf[..., half:]
        out = torch.cat([x1 * cos - x2 * sin, x2 * cos + x1 * sin], dim=-1)
    else:
        # LLAMA_ROPE_TYPE_NORM (Llama, Muse Glimmer, Muse Spark): consecutive pairs (2i, 2i+1)
        x1 = xf[..., 0::2]
        x2 = xf[..., 1::2]
        o1 = x1 * cos - x2 * sin
        o2 = x1 * sin + x2 * cos
        out = torch.stack([o1, o2], dim=-1).flatten(-2)
    return out.to(x.dtype)


def _dequant_q4_k_core(b: torch.Tensor, dtype: torch.dtype) -> torch.Tensor:
    n_blocks = b.shape[0]
    d = b[:, 0:2].contiguous().view(torch.float16).to(dtype)
    dmin = b[:, 2:4].contiguous().view(torch.float16).to(dtype)
    sc_b = b[:, 4:16]
    s_lo = sc_b[:, 0:4] & 63
    m_lo = sc_b[:, 4:8] & 63
    s_hi = (sc_b[:, 8:12] & 0x0F) | ((sc_b[:, 0:4] >> 6) << 4)
    m_hi = (sc_b[:, 8:12] >> 4) | ((sc_b[:, 4:8] >> 6) << 4)
    scales = (torch.cat([s_lo, s_hi], dim=1).to(dtype) * d).reshape(n_blocks, 4, 2)
    mins = (torch.cat([m_lo, m_hi], dim=1).to(dtype) * dmin).reshape(n_blocks, 4, 2)
    qs = b[:, 16:144].reshape(n_blocks, 4, 32)
    q_lo = (qs & 0x0F).to(dtype)
    q_hi = (qs >> 4).to(dtype)
    out_lo = scales[:, :, 0:1] * q_lo - mins[:, :, 0:1]
    out_hi = scales[:, :, 1:2] * q_hi - mins[:, :, 1:2]
    return torch.cat([out_lo, out_hi], dim=2)


_TRITON_Q4K_STATE: int = 0  # 0 = untested, 1 = verified active, -1 = disabled


def _try_triton_q4k_linear(
    x: torch.Tensor, w: _QuantLinearWeight
) -> torch.Tensor | None:
    """Use coalesced fused Triton W4A16 Q4_K GEMM on CUDA after one-time verification."""
    global _TRITON_Q4K_STATE
    if _TRITON_Q4K_STATE < 0 or not triton_q4k_available():
        return None
    if (
        not x.is_cuda
        or w.cached_tensor is not None
        or w.q4k_col is None
        or x.dtype not in (torch.bfloat16, torch.float16)
    ):
        return None
    out_dim, in_dim = w.info.shape_row_major
    if in_dim % 256 != 0:
        return None

    if _TRITON_Q4K_STATE == 0:
        try:
            with torch.no_grad():
                n_chk = min(out_dim, 128)
                x_chk = x.detach().reshape(-1, in_dim)[:1].contiguous()
                col_chk = w.q4k_col[:, :, :n_chk].contiguous()
                y_tri1 = _triton_q4k_gemm_coalesced_2d(x_chk, col_chk, n_chk, in_dim, force_split_k=1)
                y_tri4 = _triton_q4k_gemm_coalesced_2d(x_chk, col_chk, n_chk, in_dim, force_split_k=4)
                w_deq_t = triton_q4k_dequant_coalesced_t(col_chk, n_chk, in_dim, x_chk.dtype)
                y_cub = torch.matmul(x_chk, w_deq_t)
                # Reconstruct row-major slice [n_chk, K/256, 144] for exact reference check
                raw_chk = col_chk.permute(2, 0, 1).contiguous().reshape(-1, 144)
                w_ref = _dequant_q4_k_core(raw_chk, x_chk.dtype).reshape(n_chk, in_dim)
                y_ref = F.linear(x_chk, w_ref)
                ref_scale = max(1.0, float(y_ref.float().abs().max().item()))
                err1 = float((y_tri1.float() - y_ref.float()).abs().max().item())
                err4 = float((y_tri4.float() - y_ref.float()).abs().max().item())
                errc = float((y_cub.float() - y_ref.float()).abs().max().item())
                max_err = max(err1, err4, errc)
                if not math.isfinite(max_err) or (max_err / ref_scale) > 2e-2:
                    raise RuntimeError(
                        f"Triton v3 Q4_K mismatch: err1={err1:.5f} err4={err4:.5f} errc={errc:.5f} scale={ref_scale:.5f}"
                    )
                _TRITON_Q4K_STATE = 1
                if os.environ.get("EAST_LLM_VERBOSE") == "1":
                    print(
                        f"[llm] Triton v3 W4A16 Q4_K (Split-K + cuBLAS crossover) verified "
                        f"(max_err={max_err:.5f}, rel={max_err / ref_scale:.5f})",
                        file=sys.stderr,
                        flush=True,
                    )
        except Exception as exc:
            _TRITON_Q4K_STATE = -1
            if os.environ.get("EAST_LLM_VERBOSE") == "1":
                print(
                    f"[llm] Coalesced Triton Q4_K unavailable ({exc!r}); falling back to PyTorch dequant",
                    file=sys.stderr,
                    flush=True,
                )
            return None

    return triton_q4k_linear_coalesced(x, w.q4k_col, out_dim, in_dim)


def _dequant_q4_k_cuda(b: torch.Tensor, dtype: torch.dtype) -> torch.Tensor:
    if _TRITON_Q4K_STATE >= 0 and triton_q4k_available():
        try:
            return triton_q4k_dequant(b, (b.shape[0], 256), dtype)
        except Exception:
            pass
    return _dequant_q4_k_core(b, dtype)


def dequantize_ggml_torch(
    raw_u8: torch.Tensor,
    ggml_type: int,
    shape: tuple[int, ...],
    dtype: torch.dtype,
) -> torch.Tensor:
    """Vectorized pure-PyTorch dequantization directly on ``raw_u8.device`` (CUDA or CPU).

    Avoids CPU NumPy round-trips and PCIe copies so 30B Q4_K weights stay
    compact (~15.7 GB VRAM) on Blackwell GPUs while dequantizing at full HBM/GDDR7
    bandwidth.
    """
    numel = 1
    for dim in shape:
        numel *= dim
    if ggml_type == GGML_TYPE_F32:
        return raw_u8.contiguous().view(torch.float32).reshape(shape).to(dtype)
    if ggml_type == GGML_TYPE_F16:
        return raw_u8.contiguous().view(torch.float16).reshape(shape).to(dtype)
    if ggml_type == GGML_TYPE_BF16:
        return raw_u8.contiguous().view(torch.bfloat16).reshape(shape).to(dtype)
    if ggml_type == GGML_TYPE_Q8_0:
        n_blocks = numel // 32
        b = raw_u8.reshape(n_blocks, 34)
        d = b[:, 0:2].contiguous().view(torch.float16).to(dtype)
        qs = b[:, 2:34].view(torch.int8).to(dtype)
        return (d * qs).reshape(shape)
    if ggml_type == GGML_TYPE_Q4_0:
        n_blocks = numel // 32
        b = raw_u8.reshape(n_blocks, 18)
        d = b[:, 0:2].contiguous().view(torch.float16).to(dtype)
        qs = b[:, 2:18]
        lo = (qs & 0x0F).to(dtype) - 8.0
        hi = (qs >> 4).to(dtype) - 8.0
        return (d * torch.cat([lo, hi], dim=1)).reshape(shape)
    if ggml_type == GGML_TYPE_Q4_K:
        n_blocks = numel // 256
        b = raw_u8.reshape(n_blocks, 144)
        out = _dequant_q4_k_cuda(b, dtype) if b.is_cuda else _dequant_q4_k_core(b, dtype)
        return out.reshape(shape)
    if ggml_type == GGML_TYPE_Q6_K:
        n_blocks = numel // 256
        b = raw_u8.reshape(n_blocks, 210)
        ql = b[:, 0:128].reshape(n_blocks, 2, 64)
        qh = b[:, 128:192].reshape(n_blocks, 2, 32)
        sc = b[:, 192:208].view(torch.int8).reshape(n_blocks, 2, 8).to(dtype)
        d = b[:, 208:210].contiguous().view(torch.float16).to(dtype).reshape(n_blocks, 1, 1, 1)
        q1 = ((ql[:, :, 0:32] & 0x0F) | ((qh & 3) << 4)).to(torch.int16) - 32
        q2 = ((ql[:, :, 32:64] & 0x0F) | (((qh >> 2) & 3) << 4)).to(torch.int16) - 32
        q3 = ((ql[:, :, 0:32] >> 4) | (((qh >> 4) & 3) << 4)).to(torch.int16) - 32
        q4 = ((ql[:, :, 32:64] >> 4) | (((qh >> 6) & 3) << 4)).to(torch.int16) - 32
        qs = torch.stack([q1, q2, q3, q4], dim=2).reshape(n_blocks, 2, 8, 16).to(dtype)
        return (d * sc.unsqueeze(-1) * qs).reshape(shape)
    raise RuntimeError(f"Unsupported ggml quantization type {ggml_type}")


@dataclass
class _QuantLinearWeight:
    """Frozen linear weight stored compactly on device (quantized uint8 or cached tensor)."""

    gguf_name: str
    info: GgufTensorInfo
    raw_u8: torch.Tensor | None
    q4k_col: torch.Tensor | None = None
    cached_tensor: torch.Tensor | None = None

    def materialize(self, device: torch.device, dtype: torch.dtype) -> torch.Tensor:
        if self.cached_tensor is not None:
            return self.cached_tensor
        if self.raw_u8 is None and self.q4k_col is not None:
            out_dim, in_dim = self.info.shape_row_major
            if self.q4k_col.is_cuda and triton_q4k_available():
                return triton_q4k_dequant_coalesced_t(self.q4k_col, out_dim, in_dim, dtype).t()
            raw = self.q4k_col.permute(2, 0, 1).contiguous().reshape(-1)
            return dequantize_ggml_torch(raw, self.info.ggml_type, self.info.shape_row_major, dtype)
        assert self.raw_u8 is not None
        t = dequantize_ggml_torch(self.raw_u8, self.info.ggml_type, self.info.shape_row_major, dtype)
        # Cache small unquantized/tiny tensors (< 16 MB) directly; dequantize large quantized
        # matrices on the fly from GPU-resident uint8 bytes (keeps 30B model at ~15 GB VRAM).
        if t.numel() * t.element_size() <= 16 * 1024 * 1024:
            self.cached_tensor = t
        return t

    def embed_rows(self, indices: torch.Tensor, dtype: torch.dtype) -> torch.Tensor:
        """Row-selective dequantization for embedding lookup without expanding full vocab."""
        if self.cached_tensor is not None:
            return F.embedding(indices, self.cached_tensor)
        n_rows, row_dim = self.info.shape_row_major
        blk_elems, blk_bytes = _GGML_BLOCK_INFO[self.info.ggml_type]
        if self.raw_u8 is not None and row_dim % blk_elems == 0:
            row_nbytes = (row_dim // blk_elems) * blk_bytes
            flat_idx = indices.reshape(-1)
            sel_raw = self.raw_u8.reshape(n_rows, row_nbytes).index_select(0, flat_idx)
            out_shape = (*indices.shape, row_dim)
            return dequantize_ggml_torch(sel_raw, self.info.ggml_type, out_shape, dtype)
        return F.embedding(indices, self.materialize(indices.device, dtype))


class _LoraParam:
    """One trainable rank-r LoRA (A, B) pair attached to a GGUF base tensor."""

    def __init__(
        self,
        gguf_name: str,
        in_dim: int,
        out_dim: int,
        rank: int,
        alpha: float,
        use_rslora: bool,
        dropout: float,
        device: torch.device,
        dtype: torch.dtype,
        gen: torch.Generator | None = None,
    ) -> None:
        self.gguf_name = gguf_name
        self.rank = rank
        self.alpha = alpha
        self.use_rslora = use_rslora
        self.dropout = dropout
        self.scale = (alpha / math.sqrt(float(rank))) if use_rslora else (alpha / float(rank))
        a = torch.empty((rank, in_dim), device=device, dtype=dtype)
        # Kaiming uniform initialization for A, exact zeros for B (identity at step 0)
        bound = 1.0 / math.sqrt(float(in_dim))
        a.uniform_(-bound, bound, generator=gen)
        b = torch.zeros((out_dim, rank), device=device, dtype=dtype)
        self.a = torch.nn.Parameter(a)
        self.b = torch.nn.Parameter(b)


@dataclass
class _LayerWeights:
    index: int
    attn_norm: torch.Tensor
    attn_post_norm: torch.Tensor | None
    attn_q: _QuantLinearWeight
    attn_q_bias: torch.Tensor | None
    attn_k: _QuantLinearWeight
    attn_k_bias: torch.Tensor | None
    attn_v: _QuantLinearWeight
    attn_v_bias: torch.Tensor | None
    attn_o: _QuantLinearWeight
    attn_o_bias: torch.Tensor | None
    attn_q_norm: torch.Tensor | None
    attn_k_norm: torch.Tensor | None
    attn_gate: _QuantLinearWeight | None
    ffn_norm: torch.Tensor
    ffn_post_norm: torch.Tensor | None
    ffn_gate: _QuantLinearWeight
    ffn_gate_bias: torch.Tensor | None
    ffn_up: _QuantLinearWeight
    ffn_up_bias: torch.Tensor | None
    ffn_down: _QuantLinearWeight
    ffn_down_bias: torch.Tensor | None
    is_swa: bool
    rope_theta: float


class GgufCausalLM:
    """Loaded GGUF causal LM supporting inference, log-prob scoring, and LoRA training."""

    def __init__(self, gguf_path: str, device: torch.device, compute_dtype: torch.dtype) -> None:
        self.gguf_path = gguf_path
        self.device = device
        self.compute_dtype = compute_dtype

        gf = GgufFile(path=gguf_path)
        try:
            arch = _check_header(gf)
            self.arch = gf.architecture
            self.param_count = gf.param_count
            self.tokenizer = GgufTokenizer(gf)
            self.vocab_size = self.tokenizer.vocab_size

            kv = gf.kv
            p = self.arch
            self.n_layers = int(kv[f"{p}.block_count"])
            self.n_embd = int(kv[f"{p}.embedding_length"])
            self.n_heads = int(kv[f"{p}.attention.head_count"])
            self.n_kv_heads = int(kv.get(f"{p}.attention.head_count_kv", self.n_heads))
            self.head_dim = int(kv.get(f"{p}.attention.key_length", self.n_embd // self.n_heads))
            # What the header says once more has to be what the model is run with
            for key, value in (
                ("attention.value_length", self.head_dim),
                ("rope.dimension_count", self.head_dim),
                ("vocab_size", self.vocab_size),
            ):
                said = int(kv.get(f"{p}.{key}", value))
                if said != value:
                    raise refusal(gguf_path, f"has a {p}.{key} of {said}, where the engine runs it with {value}")
            self.context_length = int(kv[f"{p}.context_length"])
            self.rms_eps = float(kv[f"{p}.attention.layer_norm_rms_epsilon"])
            self.is_muse_glimmer = self.arch == "muse-glimmer"
            self.post_norm_eps = 1e-8 if self.is_muse_glimmer else self.rms_eps
            self.rope_theta_base = float(kv.get(f"{p}.rope.freq_base", 10000.0))
            self.rope_theta_swa = float(kv.get(f"{p}.rope.freq_base_swa", self.rope_theta_base))
            self.use_neox_rope = arch.neox_rope
            self.swa_window = int(kv.get(f"{p}.attention.sliding_window", 0))
            raw_swa_pat = kv.get(f"{p}.attention.sliding_window_pattern")
            if isinstance(raw_swa_pat, list) and len(raw_swa_pat) != self.n_layers:
                raise refusal(
                    gguf_path,
                    f"has a {p}.attention.sliding_window_pattern of {len(raw_swa_pat)} layers, and {self.n_layers} layers",
                )
            self.logit_scale = float(kv.get(f"{p}.logit_scale", 1.0))
            self.final_logit_softcap = float(kv.get(f"{p}.final_logit_softcapping", 0.0))

            consumed_tensors: set[str] = set()

            def consume(name: str) -> None:
                if name not in gf.tensors:
                    raise refusal(gguf_path, f"has no tensor {name}")
                consumed_tensors.add(name)

            def read_vec(name: str) -> torch.Tensor:
                consume(name)
                return torch.from_numpy(gf.read_tensor_numpy(name)).to(
                    device=device, dtype=compute_dtype
                )

            def wrap_lin(
                name: str, *, pack_q4k_col: bool = True, keep_row_major: bool = False
            ) -> _QuantLinearWeight:
                consume(name)
                return self._wrap_linear(
                    gf, name, pack_q4k_col=pack_q4k_col, keep_row_major=keep_row_major
                )

            def has(bp: str, part: str) -> bool:
                return part in arch.needs or (part in arch.may_have and f"{bp}.{part}" in gf.tensors)

            def layer_vec(bp: str, part: str) -> torch.Tensor | None:
                return read_vec(f"{bp}.{part}") if has(bp, part) else None

            has_output_weight = "output.weight" in gf.tensors
            self.tok_embd = wrap_lin(
                "token_embd.weight",
                pack_q4k_col=(not has_output_weight),
                keep_row_major=True,
            )
            if self.tok_embd.info.shape_row_major != (self.vocab_size, self.n_embd):
                raise refusal(
                    gguf_path,
                    f"has token_embd.weight of shape {self.tok_embd.info.shape_row_major}, where its header "
                    f"says {(self.vocab_size, self.n_embd)}",
                )
            self.output_norm = read_vec("output_norm.weight")
            self.rope_factors: torch.Tensor | None = None
            if self.arch == "llama" and "rope_freqs.weight" in gf.tensors:
                consume("rope_freqs.weight")
                self.rope_factors = torch.from_numpy(gf.read_tensor_numpy("rope_freqs.weight")).to(device)
            if has_output_weight:
                self.output_weight = wrap_lin("output.weight")
            else:
                self.output_weight = self.tok_embd

            self.layers: list[_LayerWeights] = []
            for il in range(self.n_layers):
                bp = f"blk.{il}"
                if isinstance(raw_swa_pat, list):
                    is_swa = bool(raw_swa_pat[il]) and self.swa_window > 0
                elif isinstance(raw_swa_pat, int) and raw_swa_pat > 0:
                    is_swa = (il % raw_swa_pat != raw_swa_pat - 1) and self.swa_window > 0
                else:
                    is_swa = self.is_muse_glimmer and (il % 4 != 3) and self.swa_window > 0
                if self.is_muse_glimmer:
                    rope_theta = self.rope_theta_swa if is_swa else 0.0
                else:
                    rope_theta = self.rope_theta_base

                self.layers.append(
                    _LayerWeights(
                        index=il,
                        attn_norm=read_vec(f"{bp}.attn_norm.weight"),
                        attn_post_norm=layer_vec(bp, "post_attention_norm.weight"),
                        attn_q=wrap_lin(f"{bp}.attn_q.weight"),
                        attn_q_bias=layer_vec(bp, "attn_q.bias"),
                        attn_k=wrap_lin(f"{bp}.attn_k.weight"),
                        attn_k_bias=layer_vec(bp, "attn_k.bias"),
                        attn_v=wrap_lin(f"{bp}.attn_v.weight"),
                        attn_v_bias=layer_vec(bp, "attn_v.bias"),
                        attn_o=wrap_lin(f"{bp}.attn_output.weight"),
                        attn_o_bias=layer_vec(bp, "attn_output.bias"),
                        attn_q_norm=layer_vec(bp, "attn_q_norm.weight"),
                        attn_k_norm=layer_vec(bp, "attn_k_norm.weight"),
                        attn_gate=wrap_lin(f"{bp}.attn_gate.weight") if has(bp, "attn_gate.weight") else None,
                        ffn_norm=read_vec(f"{bp}.ffn_norm.weight"),
                        ffn_post_norm=layer_vec(bp, "post_ffw_norm.weight"),
                        ffn_gate=wrap_lin(f"{bp}.ffn_gate.weight"),
                        ffn_gate_bias=layer_vec(bp, "ffn_gate.bias"),
                        ffn_up=wrap_lin(f"{bp}.ffn_up.weight"),
                        ffn_up_bias=layer_vec(bp, "ffn_up.bias"),
                        ffn_down=wrap_lin(f"{bp}.ffn_down.weight"),
                        ffn_down_bias=layer_vec(bp, "ffn_down.bias"),
                        is_swa=is_swa,
                        rope_theta=rope_theta,
                    )
                )

            n_ff = int(kv[f"{p}.feed_forward_length"])
            for layer in self.layers:
                if layer.ffn_up.info.shape_row_major != (n_ff, self.n_embd):
                    raise refusal(
                        gguf_path,
                        f"has {layer.ffn_up.gguf_name} of shape {layer.ffn_up.info.shape_row_major}, where its "
                        f"header says {(n_ff, self.n_embd)}",
                    )

            unread = sorted(set(gf.tensors.keys()) - consumed_tensors)
            if unread:
                preview = ", ".join(unread[:8])
                extra = f" (+{len(unread) - 8} more)" if len(unread) > 8 else ""
                raise refusal(gguf_path, f"has tensors the engine does not know of {self.arch!r}: {preview}{extra}")
        finally:
            gf.close()

    def _rope(self, positions: torch.Tensor, theta: float) -> tuple[torch.Tensor, torch.Tensor] | None:
        return _rope_cos_sin(positions, self.head_dim, theta, self.device, self.rope_factors)

    def _wrap_linear(
        self,
        gf: GgufFile,
        name: str,
        *,
        pack_q4k_col: bool = True,
        keep_row_major: bool = False,
    ) -> _QuantLinearWeight:
        info = gf.tensors[name]
        raw_np = np.frombuffer(gf.tensor_bytes(name), dtype=np.uint8).copy()
        raw_u8 = torch.from_numpy(raw_np).to(device=self.device, non_blocking=False)
        q4k_col: torch.Tensor | None = None
        if (
            pack_q4k_col
            and self.device.type == "cuda"
            and triton_q4k_available()
            and info.ggml_type == GGML_TYPE_Q4_K
            and len(info.shape_row_major) == 2
            and info.shape_row_major[1] % 256 == 0
        ):
            out_dim, in_dim = info.shape_row_major
            q4k_col = pack_q4k_coalesced(raw_u8, out_dim, in_dim)
            if not keep_row_major:
                raw_u8_opt: torch.Tensor | None = None
                return _QuantLinearWeight(gguf_name=name, info=info, raw_u8=raw_u8_opt, q4k_col=q4k_col)
        return _QuantLinearWeight(gguf_name=name, info=info, raw_u8=raw_u8, q4k_col=q4k_col)

    def _linear(
        self,
        x: torch.Tensor,
        w: _QuantLinearWeight,
        loras: dict[str, _LoraParam] | None,
        lora_scale: float,
        training: bool,
        bias: torch.Tensor | None = None,
    ) -> torch.Tensor:
        y = _try_triton_q4k_linear(x, w)
        if y is None:
            mat = w.materialize(self.device, self.compute_dtype)
            y = F.linear(x, mat, bias)
        elif bias is not None:
            y = y + bias
        if loras is not None and lora_scale != 0.0:
            lp = loras.get(w.gguf_name)
            if lp is not None:
                lx = F.dropout(x, p=lp.dropout, training=training) if (training and lp.dropout > 0.0) else x
                a_w = lp.a if lp.a.dtype == lx.dtype else lp.a.to(lx.dtype)
                b_w = lp.b if lp.b.dtype == lx.dtype else lp.b.to(lx.dtype)
                delta = F.linear(F.linear(lx, a_w), b_w)
                y = y + delta * (lp.scale * lora_scale)
        return y

    def create_lora_params(
        self,
        rank: int,
        alpha: float,
        dropout: float,
        target_modules: list[str],
        use_rslora: bool,
        seed: int,
        init_gguf_bytes: bytes | None = None,
    ) -> dict[str, _LoraParam]:
        """Initialize (or warm-start from GGUF LoRA bytes) trainable LoRA parameters."""
        init_map: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        if init_gguf_bytes is not None:
            _arch, _init_alpha, init_map = read_gguf_lora(init_gguf_bytes)

        gen = torch.Generator(device=self.device)
        gen.manual_seed(int(seed) & 0x7FFFFFFF)
        suffixes = [TARGET_MODULE_TO_GGUF.get(m, m) for m in target_modules]
        out: dict[str, _LoraParam] = {}

        for layer in self.layers:
            candidates: list[_QuantLinearWeight] = [
                layer.attn_q,
                layer.attn_k,
                layer.attn_v,
                layer.attn_o,
                layer.ffn_gate,
                layer.ffn_up,
                layer.ffn_down,
            ]
            if layer.attn_gate is not None:
                candidates.append(layer.attn_gate)
            for lw in candidates:
                if not any(lw.gguf_name.endswith(sfx) for sfx in suffixes):
                    continue
                out_dim, in_dim = lw.info.shape_row_major
                lp = _LoraParam(
                    gguf_name=lw.gguf_name,
                    in_dim=in_dim,
                    out_dim=out_dim,
                    rank=rank,
                    alpha=alpha,
                    use_rslora=use_rslora,
                    dropout=dropout,
                    device=self.device,
                    dtype=torch.float32,
                    gen=gen,
                )
                if lw.gguf_name in init_map:
                    a_np, b_np = init_map[lw.gguf_name]
                    if a_np.shape == tuple(lp.a.shape) and b_np.shape == tuple(lp.b.shape):
                        with torch.no_grad():
                            lp.a.copy_(torch.from_numpy(a_np).to(device=self.device, dtype=torch.float32))
                            lp.b.copy_(torch.from_numpy(b_np).to(device=self.device, dtype=torch.float32))
                out[lw.gguf_name] = lp

        if not out:
            raise RuntimeError(
                f"No linear projections matched target_modules={target_modules!r} in '{self.gguf_path}'"
            )
        return out

    def _linear_weight_shapes(self) -> dict[str, tuple[int, int]]:
        shapes: dict[str, tuple[int, int]] = {}
        for layer in self.layers:
            weights: list[_QuantLinearWeight] = [
                layer.attn_q,
                layer.attn_k,
                layer.attn_v,
                layer.attn_o,
                layer.ffn_gate,
                layer.ffn_up,
                layer.ffn_down,
            ]
            if layer.attn_gate is not None:
                weights.append(layer.attn_gate)
            for lw in weights:
                out_d, in_d = lw.info.shape_row_major
                shapes[lw.gguf_name] = (out_d, in_d)
        if len(self.output_weight.info.shape_row_major) == 2:
            o_d, i_d = self.output_weight.info.shape_row_major
            shapes[self.output_weight.gguf_name] = (o_d, i_d)
        return shapes

    def load_frozen_lora(self, gguf_lora_bytes: bytes) -> dict[str, _LoraParam]:
        """Load frozen LoRA tensors from GGUF v3 LoRA bytes for inference/scoring."""
        arch, eff_alpha, pairs = read_gguf_lora(gguf_lora_bytes)
        if arch != self.arch:
            raise RuntimeError(
                f"LoRA adapter architecture '{arch}' does not match base model architecture '{self.arch}'"
            )
        base_shapes = self._linear_weight_shapes()
        out: dict[str, _LoraParam] = {}
        for base_name, (a_np, b_np) in pairs.items():
            rank, in_dim = a_np.shape
            out_dim, _ = b_np.shape
            expected_shape = base_shapes.get(base_name)
            if expected_shape is None:
                raise RuntimeError(
                    f"LoRA tensor '{base_name}' does not match any projection in '{self.gguf_path}'"
                )
            if expected_shape != (out_dim, in_dim):
                raise RuntimeError(
                    f"LoRA tensor '{base_name}' shape ({out_dim}, {in_dim}) does not match "
                    f"base projection shape {expected_shape}"
                )
            lp = _LoraParam(
                gguf_name=base_name,
                in_dim=in_dim,
                out_dim=out_dim,
                rank=rank,
                alpha=eff_alpha,
                use_rslora=False,  # effective_alpha already folds rsLoRA factor!
                dropout=0.0,
                device=self.device,
                dtype=self.compute_dtype,
            )
            with torch.no_grad():
                lp.a.copy_(torch.from_numpy(a_np).to(device=self.device, dtype=self.compute_dtype))
                lp.b.copy_(torch.from_numpy(b_np).to(device=self.device, dtype=self.compute_dtype))
            lp.a.requires_grad_(False)
            lp.b.requires_grad_(False)
            out[base_name] = lp
        return out

    def export_lora_gguf(self, loras: dict[str, _LoraParam], rank: int, alpha: float, use_rslora: bool) -> bytes:
        """Pack LoRA tensors into standard GGUF v3 LoRA bytes loadable by ``llama.cpp``."""
        eff_alpha = alpha * math.sqrt(float(rank)) if use_rslora else alpha
        tensors = {
            name: (
                lp.a.detach().to(device="cpu", dtype=torch.float32).numpy(),
                lp.b.detach().to(device="cpu", dtype=torch.float32).numpy(),
            )
            for name, lp in loras.items()
        }
        return write_gguf_lora(self.arch, eff_alpha, tensors)

    def _layer_lora_tensors(
        self, layer: _LayerWeights, loras: dict[str, _LoraParam] | None
    ) -> list[torch.Tensor]:
        if loras is None:
            return []
        tensors: list[torch.Tensor] = []
        weights: list[_QuantLinearWeight] = [
            layer.attn_q,
            layer.attn_k,
            layer.attn_v,
            layer.attn_o,
            layer.ffn_gate,
            layer.ffn_up,
            layer.ffn_down,
        ]
        if layer.attn_gate is not None:
            weights.append(layer.attn_gate)
        for lw in weights:
            lp = loras.get(lw.gguf_name)
            if lp is not None:
                tensors.append(lp.a)
                tensors.append(lp.b)
        return tensors

    def _forward_layer(
        self,
        layer: _LayerWeights,
        h: torch.Tensor,
        rope_cs: tuple[torch.Tensor, torch.Tensor] | None,
        gqa_rep: int,
        loras: dict[str, _LoraParam] | None,
        lora_scale: float,
        kv_pair: tuple[torch.Tensor, torch.Tensor] | None,
        pos_offset: int,
        training: bool,
        swa_causal_mask: torch.Tensor | None = None,
    ) -> tuple[torch.Tensor, tuple[torch.Tensor, torch.Tensor] | None]:
        bsz, seq_len, _ = h.shape
        residual = h
        attn_inp = _rms_norm(h, layer.attn_norm, self.rms_eps)

        q = self._linear(attn_inp, layer.attn_q, loras, lora_scale, training, layer.attn_q_bias)
        k = self._linear(attn_inp, layer.attn_k, loras, lora_scale, training, layer.attn_k_bias)
        v = self._linear(attn_inp, layer.attn_v, loras, lora_scale, training, layer.attn_v_bias)

        q = q.view(bsz, seq_len, self.n_heads, self.head_dim).transpose(1, 2)
        k = k.view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)
        v = v.view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)

        if layer.attn_q_norm is not None:
            q = _rms_norm(q, layer.attn_q_norm, self.rms_eps)
        if layer.attn_k_norm is not None:
            k = _rms_norm(k, layer.attn_k_norm, self.rms_eps)

        q = _apply_rope_cached(q, rope_cs, neox=self.use_neox_rope)
        k = _apply_rope_cached(k, rope_cs, neox=self.use_neox_rope)

        updated_kv: tuple[torch.Tensor, torch.Tensor] | None = None
        if kv_pair is not None:
            pk, pv = kv_pair
            k = torch.cat([pk, k], dim=2)
            v = torch.cat([pv, v], dim=2)
            updated_kv = (k, v)
        elif not training:
            updated_kv = (k, v)

        total_k = k.shape[2]
        use_gqa = gqa_rep > 1
        if seq_len == 1:
            k_start = (
                max(0, total_k - self.swa_window)
                if (layer.is_swa and self.swa_window > 0)
                else 0
            )
            q_g = q.view(bsz, self.n_kv_heads, gqa_rep, self.head_dim)
            attn_out = F.scaled_dot_product_attention(
                q_g, k[:, :, k_start:total_k, :], v[:, :, k_start:total_k, :], is_causal=False
            )
            attn_out = attn_out.reshape(bsz, 1, self.n_heads * self.head_dim)
        elif kv_pair is None and (
            not (layer.is_swa and self.swa_window > 0) or seq_len <= self.swa_window
        ):
            # Pure causal FlashAttention / CuDNN SDPA (zero dense mask materialization!)
            attn_out = F.scaled_dot_product_attention(
                q, k, v, is_causal=True, enable_gqa=use_gqa
            )
            attn_out = attn_out.transpose(1, 2).contiguous().view(bsz, seq_len, self.n_heads * self.head_dim)
        elif kv_pair is None and swa_causal_mask is not None:
            attn_out = F.scaled_dot_product_attention(
                q, k, v, attn_mask=swa_causal_mask, enable_gqa=use_gqa
            )
            attn_out = attn_out.transpose(1, 2).contiguous().view(bsz, seq_len, self.n_heads * self.head_dim)
        else:
            q_pos = torch.arange(pos_offset, pos_offset + seq_len, device=self.device)[:, None]
            k_pos = torch.arange(0, total_k, device=self.device)[None, :]
            mask = k_pos <= q_pos
            if layer.is_swa and self.swa_window > 0:
                mask = mask & ((q_pos - k_pos) < self.swa_window)
            attn_out = F.scaled_dot_product_attention(
                q, k, v, attn_mask=mask[None, None, :, :], enable_gqa=use_gqa
            )
            attn_out = attn_out.transpose(1, 2).contiguous().view(bsz, seq_len, self.n_heads * self.head_dim)

        if layer.attn_gate is not None:
            gate = torch.sigmoid(self._linear(attn_inp, layer.attn_gate, loras, lora_scale, training))
            attn_out = attn_out * gate

        attn_proj = self._linear(attn_out, layer.attn_o, loras, lora_scale, training, layer.attn_o_bias)
        if layer.attn_post_norm is not None:
            attn_proj = _rms_norm(attn_proj, layer.attn_post_norm, self.post_norm_eps)
        h = residual + attn_proj

        ffn_res = h
        ffn_in = _rms_norm(h, layer.ffn_norm, self.rms_eps)
        f_gate = self._linear(ffn_in, layer.ffn_gate, loras, lora_scale, training, layer.ffn_gate_bias)
        f_up = self._linear(ffn_in, layer.ffn_up, loras, lora_scale, training, layer.ffn_up_bias)
        ffn_out = self._linear(
            F.silu(f_gate) * f_up, layer.ffn_down, loras, lora_scale, training, layer.ffn_down_bias
        )
        if layer.ffn_post_norm is not None:
            ffn_out = _rms_norm(ffn_out, layer.ffn_post_norm, self.post_norm_eps)
        h = ffn_res + ffn_out
        return h, updated_kv

    def forward_hidden(
        self,
        input_ids: torch.Tensor,
        *,
        loras: dict[str, _LoraParam] | None = None,
        lora_scale: float = 1.0,
        kv_cache: list[tuple[torch.Tensor, torch.Tensor]] | None = None,
        pos_offset: int = 0,
        training: bool = False,
        gradient_checkpointing: bool = False,
    ) -> tuple[torch.Tensor, list[tuple[torch.Tensor, torch.Tensor]] | None]:
        """Compute final normalized hidden states ``[B, T, n_embd]``."""
        _bsz, seq_len = input_ids.shape
        h = self.tok_embd.embed_rows(input_ids, self.compute_dtype)
        if self.is_muse_glimmer:
            h = _rms_norm(h, None, self.rms_eps)

        positions = torch.arange(pos_offset, pos_offset + seq_len, device=self.device, dtype=torch.long)
        # Precompute RoPE (cos, sin) ONCE per unique theta across all layers!
        rope_cache: dict[float, tuple[torch.Tensor, torch.Tensor] | None] = {}
        for layer in self.layers:
            if layer.rope_theta not in rope_cache:
                rope_cache[layer.rope_theta] = self._rope(positions, layer.rope_theta)

        # Precompute SWA causal mask ONCE when seq_len > swa_window and no prior KV cache
        swa_causal_mask: torch.Tensor | None = None
        if (
            seq_len > 1
            and (kv_cache is None or len(kv_cache) == 0)
            and self.swa_window > 0
            and seq_len > self.swa_window
            and any(layer.is_swa for layer in self.layers)
        ):
            q_pos = torch.arange(0, seq_len, device=self.device)[:, None]
            k_pos = torch.arange(0, seq_len, device=self.device)[None, :]
            swa_causal_mask = ((k_pos <= q_pos) & ((q_pos - k_pos) < self.swa_window))[None, None, :, :]

        new_cache: list[tuple[torch.Tensor, torch.Tensor]] | None = [] if kv_cache is not None else None
        gqa_rep = self.n_heads // self.n_kv_heads

        for il, layer in enumerate(self.layers):
            rope_cs = rope_cache[layer.rope_theta]
            if training and gradient_checkpointing and kv_cache is None:
                layer_params = self._layer_lora_tensors(layer, loras)

                def _ckpt_fn(
                    h_in: torch.Tensor,
                    *_params: torch.Tensor,
                    _layer: _LayerWeights = layer,
                    _rcs: tuple[torch.Tensor, torch.Tensor] | None = rope_cs,
                ) -> torch.Tensor:
                    h_out, _ = self._forward_layer(
                        _layer,
                        h_in,
                        _rcs,
                        gqa_rep,
                        loras,
                        lora_scale,
                        None,
                        pos_offset,
                        True,
                        swa_causal_mask,
                    )
                    return h_out

                h = torch_ckpt.checkpoint(_ckpt_fn, h, *layer_params, use_reentrant=False)  # type: ignore[assignment]
            else:
                kv_pair = kv_cache[il] if (kv_cache is not None and il < len(kv_cache)) else None
                h, updated_kv = self._forward_layer(
                    layer,
                    h,
                    rope_cs,
                    gqa_rep,
                    loras,
                    lora_scale,
                    kv_pair,
                    pos_offset,
                    training,
                    swa_causal_mask,
                )
                if new_cache is not None and updated_kv is not None:
                    new_cache.append(updated_kv)

        h = _rms_norm(h, self.output_norm, self.rms_eps)
        return h, new_cache

    def project_logits(
        self,
        hidden: torch.Tensor,
        loras: dict[str, _LoraParam] | None = None,
        lora_scale: float = 1.0,
        training: bool = False,
    ) -> torch.Tensor:
        w = self.output_weight
        out_dim, in_dim = w.info.shape_row_major
        blk_elems, blk_bytes = _GGML_BLOCK_INFO[w.info.ggml_type]
        tri_logits = _try_triton_q4k_linear(hidden, w)
        if tri_logits is not None:
            logits = tri_logits
            if loras is not None and lora_scale != 0.0:
                lp = loras.get(w.gguf_name)
                if lp is not None:
                    lx = F.dropout(hidden, p=lp.dropout, training=training) if (training and lp.dropout > 0.0) else hidden
                    a_w = lp.a if lp.a.dtype == lx.dtype else lp.a.to(lx.dtype)
                    b_w = lp.b if lp.b.dtype == lx.dtype else lp.b.to(lx.dtype)
                    logits = logits + F.linear(F.linear(lx, a_w), b_w) * (lp.scale * lora_scale)
        elif (
            w.cached_tensor is None
            and w.raw_u8 is not None
            and out_dim > 32768
            and in_dim % blk_elems == 0
        ):
            row_nbytes = (in_dim // blk_elems) * blk_bytes
            raw_rows = w.raw_u8.reshape(out_dim, row_nbytes)
            chunks: list[torch.Tensor] = []
            step = 32768
            for start in range(0, out_dim, step):
                end = min(start + step, out_dim)
                w_chunk = dequantize_ggml_torch(
                    raw_rows[start:end], w.info.ggml_type, (end - start, in_dim), self.compute_dtype
                )
                chunks.append(F.linear(hidden, w_chunk))
            logits = torch.cat(chunks, dim=-1)
            if loras is not None and lora_scale != 0.0:
                lp = loras.get(w.gguf_name)
                if lp is not None:
                    lx = F.dropout(hidden, p=lp.dropout, training=training) if (training and lp.dropout > 0.0) else hidden
                    a_w = lp.a if lp.a.dtype == lx.dtype else lp.a.to(lx.dtype)
                    b_w = lp.b if lp.b.dtype == lx.dtype else lp.b.to(lx.dtype)
                    logits = logits + F.linear(F.linear(lx, a_w), b_w) * (lp.scale * lora_scale)
        else:
            logits = self._linear(hidden, w, loras, lora_scale, training)
        if self.logit_scale != 1.0:
            logits = logits * self.logit_scale
        if self.final_logit_softcap > 0.0:
            logits = self.final_logit_softcap * torch.tanh(logits / self.final_logit_softcap)
        return logits

    def chunked_causal_ce_loss(
        self,
        input_ids: torch.Tensor,
        labels: torch.Tensor,
        loras: dict[str, _LoraParam] | None,
        lora_scale: float,
        training: bool,
        chunk_tokens: int = 128,
        gradient_checkpointing: bool = False,
        sample_weights: torch.Tensor | None = None,
        weight_denom: float | None = None,
    ) -> tuple[torch.Tensor, int]:
        """Memory-bounded chunked cross-entropy avoiding ``[T, 202K]`` FP32 logit spikes.

        When ``sample_weights`` (shape ``[B]``) is provided, computes the weighted
        sum of per-example mean token losses divided by ``weight_denom`` (or by
        this batch's active weight sum when ``weight_denom`` is omitted).
        """
        hidden, _ = self.forward_hidden(
            input_ids[:, :-1],
            loras=loras,
            lora_scale=lora_scale,
            training=training,
            gradient_checkpointing=gradient_checkpointing,
        )
        targets = labels[:, 1:]
        bsz, seq_m1 = targets.shape
        flat_h = hidden.reshape(-1, hidden.shape[-1])
        flat_t = targets.reshape(-1)
        valid_mask = flat_t != -100
        n_valid = int(valid_mask.sum().item())
        if n_valid == 0:
            return torch.zeros((), device=self.device, dtype=torch.float32, requires_grad=training), 0

        sel_h = flat_h[valid_mask]
        sel_t = flat_t[valid_mask]

        if sample_weights is None:
            total_loss = torch.zeros((), device=self.device, dtype=torch.float32)
            for start in range(0, n_valid, chunk_tokens):
                end = min(start + chunk_tokens, n_valid)
                logits = self.project_logits(sel_h[start:end], loras, lora_scale, training).float()
                total_loss = total_loss + F.cross_entropy(logits, sel_t[start:end], reduction="sum")
            return total_loss / float(n_valid), n_valid

        per_ex_counts = (targets != -100).sum(dim=1)  # [B]
        active_w = torch.where(per_ex_counts > 0, sample_weights.float(), torch.zeros_like(sample_weights.float()))
        denom = float(weight_denom) if weight_denom is not None else float(active_w.sum().item())
        if denom <= 0.0:
            return torch.zeros((), device=self.device, dtype=torch.float32, requires_grad=training), 0
        per_ex_tok_w = active_w / (denom * per_ex_counts.clamp(min=1).float())  # [B]
        flat_w = per_ex_tok_w[:, None].expand(bsz, seq_m1).reshape(-1)[valid_mask]

        total_loss = torch.zeros((), device=self.device, dtype=torch.float32)
        for start in range(0, n_valid, chunk_tokens):
            end = min(start + chunk_tokens, n_valid)
            logits = self.project_logits(sel_h[start:end], loras, lora_scale, training).float()
            ce = F.cross_entropy(logits, sel_t[start:end], reduction="none")
            total_loss = total_loss + (ce * flat_w[start:end]).sum()
        return total_loss, n_valid

    def completion_token_logprobs(
        self,
        full_ids: list[int],
        prompt_len: int,
        loras: dict[str, _LoraParam] | None,
        lora_scale: float,
        training: bool,
        gradient_checkpointing: bool = False,
        chunk_tokens: int = 128,
    ) -> torch.Tensor:
        """Return per-token log-probabilities for ``full_ids[prompt_len:]``."""
        comp_len = len(full_ids) - prompt_len
        if comp_len <= 0:
            return torch.empty((0,), device=self.device, dtype=torch.float32)
        inp = torch.tensor([full_ids[:-1]], device=self.device, dtype=torch.long)
        hidden, _ = self.forward_hidden(
            inp,
            loras=loras,
            lora_scale=lora_scale,
            training=training,
            gradient_checkpointing=gradient_checkpointing,
        )
        start_pos = max(0, prompt_len - 1)
        pred_h = hidden[0, start_pos : start_pos + comp_len]
        tgt = torch.tensor(full_ids[prompt_len:], device=self.device, dtype=torch.long)
        parts: list[torch.Tensor] = []
        for start in range(0, comp_len, chunk_tokens):
            end = min(start + chunk_tokens, comp_len)
            logits = self.project_logits(pred_h[start:end], loras, lora_scale, training).float()
            lp = F.log_softmax(logits, dim=-1).gather(1, tgt[start:end, None]).squeeze(1)
            parts.append(lp)
        return torch.cat(parts, dim=0)

    def batch_completion_token_logprobs(
        self,
        full_ids_list: list[list[int]],
        prompt_lens: list[int],
        loras: dict[str, _LoraParam] | None,
        lora_scale: float,
        training: bool,
        gradient_checkpointing: bool = False,
        chunk_tokens: int = 128,
    ) -> list[torch.Tensor]:
        """Batched teacher-forced completion log-probs using exact causal right-padding."""
        bsz = len(full_ids_list)
        if bsz == 0:
            return []
        if bsz == 1:
            return [
                self.completion_token_logprobs(
                    full_ids_list[0],
                    prompt_lens[0],
                    loras=loras,
                    lora_scale=lora_scale,
                    training=training,
                    gradient_checkpointing=gradient_checkpointing,
                    chunk_tokens=chunk_tokens,
                )
            ]

        inp_lens = [max(1, len(seq) - 1) for seq in full_ids_list]
        max_inp = max(inp_lens)
        pad_id = self.tokenizer.bos_id if 0 <= self.tokenizer.bos_id < self.vocab_size else 0
        inp_batch = torch.full((bsz, max_inp), pad_id, device=self.device, dtype=torch.long)
        for i, seq in enumerate(full_ids_list):
            if len(seq) > 1:
                inp_batch[i, : len(seq) - 1] = torch.tensor(seq[:-1], device=self.device, dtype=torch.long)

        hidden, _ = self.forward_hidden(
            inp_batch,
            loras=loras,
            lora_scale=lora_scale,
            training=training,
            gradient_checkpointing=gradient_checkpointing,
        )
        results: list[torch.Tensor] = []
        for i, seq in enumerate(full_ids_list):
            p_len = prompt_lens[i]
            comp_len = len(seq) - p_len
            if comp_len <= 0:
                results.append(torch.empty((0,), device=self.device, dtype=torch.float32))
                continue
            start_pos = max(0, p_len - 1)
            pred_h = hidden[i, start_pos : start_pos + comp_len]
            tgt = torch.tensor(seq[p_len:], device=self.device, dtype=torch.long)
            parts: list[torch.Tensor] = []
            for start in range(0, comp_len, chunk_tokens):
                end = min(start + chunk_tokens, comp_len)
                logits = self.project_logits(pred_h[start:end], loras, lora_scale, training).float()
                lp = F.log_softmax(logits, dim=-1).gather(1, tgt[start:end, None]).squeeze(1)
                parts.append(lp)
            results.append(torch.cat(parts, dim=0))
        return results

    def _forward_layer_static(
        self,
        layer: _LayerWeights,
        h: torch.Tensor,
        rope_cs: tuple[torch.Tensor, torch.Tensor] | None,
        gqa_rep: int,
        loras: dict[str, _LoraParam] | None,
        lora_scale: float,
        k_buf: torch.Tensor,
        v_buf: torch.Tensor,
        cur_len: int,
        k_start: int,
        attn_mask: torch.Tensor | None,
    ) -> torch.Tensor:
        bsz, seq_len, _ = h.shape
        residual = h
        attn_inp = _rms_norm(h, layer.attn_norm, self.rms_eps)

        q = self._linear(attn_inp, layer.attn_q, loras, lora_scale, False, layer.attn_q_bias)
        k = self._linear(attn_inp, layer.attn_k, loras, lora_scale, False, layer.attn_k_bias)
        v = self._linear(attn_inp, layer.attn_v, loras, lora_scale, False, layer.attn_v_bias)

        q = q.view(bsz, seq_len, self.n_heads, self.head_dim).transpose(1, 2)
        k = k.view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)
        v = v.view(bsz, seq_len, self.n_kv_heads, self.head_dim).transpose(1, 2)

        if layer.attn_q_norm is not None:
            q = _rms_norm(q, layer.attn_q_norm, self.rms_eps)
        if layer.attn_k_norm is not None:
            k = _rms_norm(k, layer.attn_k_norm, self.rms_eps)

        q = _apply_rope_cached(q, rope_cs, neox=self.use_neox_rope)
        k = _apply_rope_cached(k, rope_cs, neox=self.use_neox_rope)

        total_k = cur_len + seq_len
        k_buf[:, :, cur_len:total_k, :] = k
        v_buf[:, :, cur_len:total_k, :] = v

        k_slice = k_buf[:, :, k_start:total_k, :]
        v_slice = v_buf[:, :, k_start:total_k, :]

        if seq_len == 1:
            # Zero-GQA-expansion decode attention: group the `gqa_rep` query heads per KV head
            # into the Q sequence axis `[B, n_kv_heads, gqa_rep, D]` so SDPA reads K/V ONCE
            # instead of `repeat_interleave(gqa_rep)` (16x less KV bandwidth on Muse Glimmer!).
            q_g = q.view(bsz, self.n_kv_heads, gqa_rep, self.head_dim)
            attn_out = F.scaled_dot_product_attention(
                q_g, k_slice, v_slice, attn_mask=attn_mask, is_causal=False
            )
            attn_out = attn_out.reshape(bsz, 1, self.n_heads * self.head_dim)
        else:
            attn_out = F.scaled_dot_product_attention(
                q, k_slice, v_slice, attn_mask=attn_mask, enable_gqa=(gqa_rep > 1)
            )
            attn_out = attn_out.transpose(1, 2).contiguous().view(bsz, seq_len, self.n_heads * self.head_dim)

        if layer.attn_gate is not None:
            gate = torch.sigmoid(self._linear(attn_inp, layer.attn_gate, loras, lora_scale, False))
            attn_out = attn_out * gate

        attn_proj = self._linear(attn_out, layer.attn_o, loras, lora_scale, False, layer.attn_o_bias)
        if layer.attn_post_norm is not None:
            attn_proj = _rms_norm(attn_proj, layer.attn_post_norm, self.post_norm_eps)
        h = residual + attn_proj

        ffn_res = h
        ffn_in = _rms_norm(h, layer.ffn_norm, self.rms_eps)
        f_gate = self._linear(ffn_in, layer.ffn_gate, loras, lora_scale, False, layer.ffn_gate_bias)
        f_up = self._linear(ffn_in, layer.ffn_up, loras, lora_scale, False, layer.ffn_up_bias)
        ffn_out = self._linear(
            F.silu(f_gate) * f_up, layer.ffn_down, loras, lora_scale, False, layer.ffn_down_bias
        )
        if layer.ffn_post_norm is not None:
            ffn_out = _rms_norm(ffn_out, layer.ffn_post_norm, self.post_norm_eps)
        return ffn_res + ffn_out

    @torch.no_grad()
    def prefill_prefix(
        self,
        prefix_ids: list[int],
        *,
        loras: dict[str, _LoraParam] | None = None,
        lora_scale: float = 1.0,
    ) -> tuple[list[tuple[torch.Tensor, torch.Tensor]], torch.Tensor]:
        """Prefill a shared prompt prefix once, returning ``(kv_cache, last_hidden[1, 1, D])``."""
        inp = torch.tensor([prefix_ids], device=self.device, dtype=torch.long)
        hidden, cache = self.forward_hidden(
            inp, loras=loras, lora_scale=lora_scale, kv_cache=[], pos_offset=0, training=False
        )
        assert cache is not None
        return cache, hidden[:, -1:, :].clone()

    @torch.no_grad()
    def generate_batch_tokens(
        self,
        prompt_ids_list: list[list[int]],
        *,
        max_tokens: int,
        temperature: float,
        top_p: float,
        top_k: int,
        min_p: float,
        repeat_penalty: float,
        seeds: list[int],
        stop_strings: list[str],
        loras: dict[str, _LoraParam] | None = None,
        lora_scale: float = 1.0,
        grammar: JsonSchemaPrefixValidator | None = None,
        lazy_grammar_trigger: str | None = None,
        shared_prefix_len: int = 0,
        shared_prefix_kv: list[tuple[torch.Tensor, torch.Tensor]] | None = None,
        shared_prefix_last_hidden: torch.Tensor | None = None,
    ) -> list[tuple[list[int], str, str]]:
        """Batched autoregressive generation with static KV cache, zero-GQA-expansion decode,
        active-row compaction, and optional shared prefix reuse.

        All active prompts share one GPU forward sweep per decode step while preserving
        exact per-sequence RoPE positions, SWA windows, and grammar constraints.
        """
        bsz = len(prompt_ids_list)
        if bsz == 0:
            return []

        norm_prompts = [p if p else [max(0, self.tokenizer.bos_id)] for p in prompt_ids_list]
        p_len = shared_prefix_len if shared_prefix_kv is not None else 0
        suffixes = [p[p_len:] for p in norm_prompts]
        suf_lens = [len(s) for s in suffixes]
        max_suf = max(suf_lens)
        all_valid = max_suf == 0 or min(suf_lens) == max_suf
        capacity = p_len + max_suf + max(0, max_tokens) + 1

        k_bufs = [
            torch.empty(
                (bsz, self.n_kv_heads, capacity, self.head_dim),
                device=self.device,
                dtype=self.compute_dtype,
            )
            for _ in range(self.n_layers)
        ]
        v_bufs = [
            torch.empty(
                (bsz, self.n_kv_heads, capacity, self.head_dim),
                device=self.device,
                dtype=self.compute_dtype,
            )
            for _ in range(self.n_layers)
        ]
        slot_valid = torch.zeros((bsz, capacity), device=self.device, dtype=torch.bool)
        slot_pos = torch.zeros((bsz, capacity), device=self.device, dtype=torch.long)

        if p_len > 0 and shared_prefix_kv is not None:
            for il in range(self.n_layers):
                pk, pv = shared_prefix_kv[il]
                k_bufs[il][:, :, :p_len, :] = pk.expand(bsz, -1, -1, -1)
                v_bufs[il][:, :, :p_len, :] = pv.expand(bsz, -1, -1, -1)
            slot_valid[:, :p_len] = True
            slot_pos[:, :p_len] = torch.arange(p_len, device=self.device, dtype=torch.long)[None, :]

        gqa_rep = self.n_heads // self.n_kv_heads
        unique_thetas = sorted({layer.rope_theta for layer in self.layers})
        has_swa_layers = self.swa_window > 0 and any(layer.is_swa for layer in self.layers)
        cur_len = p_len

        if max_suf > 0:
            pad_id = self.tokenizer.bos_id if 0 <= self.tokenizer.bos_id < self.vocab_size else 0
            suf_tensor = torch.full((bsz, max_suf), pad_id, device=self.device, dtype=torch.long)
            q_pos_suf = torch.zeros((bsz, max_suf), device=self.device, dtype=torch.long)
            for i, suf in enumerate(suffixes):
                L = len(suf)
                gap = max_suf - L
                if L > 0:
                    suf_tensor[i, gap:] = torch.tensor(suf, device=self.device, dtype=torch.long)
                    slot_valid[i, p_len + gap : p_len + max_suf] = True
                    pos_seq = torch.arange(p_len, p_len + L, device=self.device, dtype=torch.long)
                    slot_pos[i, p_len + gap : p_len + max_suf] = pos_seq
                    q_pos_suf[i, gap:] = pos_seq

            # Precompute prefill RoPE & attention masks ONCE outside the 52-layer loop
            prefill_rope = {th: self._rope(q_pos_suf, th) for th in unique_thetas}
            total_k_pre = cur_len + max_suf
            q_j = torch.arange(cur_len, total_k_pre, device=self.device)[None, :, None]
            k_j = torch.arange(0, total_k_pre, device=self.device)[None, None, :]
            base_pre_mask = (k_j <= q_j) & slot_valid[:, None, :total_k_pre]
            q_is_pad = ~slot_valid[:, cur_len:total_k_pre, None]
            pad_self = q_is_pad & (k_j == q_j)
            pre_mask_full = (base_pre_mask | pad_self)[:, None, :, :]
            pre_mask_swa = (
                (
                    (base_pre_mask & ((q_pos_suf[:, :, None] - slot_pos[:, None, :total_k_pre]) < self.swa_window))
                    | pad_self
                )[:, None, :, :]
                if has_swa_layers
                else pre_mask_full
            )

            h = self.tok_embd.embed_rows(suf_tensor, self.compute_dtype)
            if self.is_muse_glimmer:
                h = _rms_norm(h, None, self.rms_eps)
            for il, layer in enumerate(self.layers):
                h = self._forward_layer_static(
                    layer,
                    h,
                    prefill_rope[layer.rope_theta],
                    gqa_rep,
                    loras,
                    lora_scale,
                    k_bufs[il],
                    v_bufs[il],
                    cur_len,
                    0,
                    pre_mask_swa if (layer.is_swa and self.swa_window > 0) else pre_mask_full,
                )
            h = _rms_norm(h, self.output_norm, self.rms_eps)
            last_h = h[:, -1, :]
            if p_len > 0 and shared_prefix_last_hidden is not None:
                for i, L in enumerate(suf_lens):
                    if L == 0:
                        last_h[i] = shared_prefix_last_hidden[0, 0]
            cur_len += max_suf
        else:
            assert shared_prefix_last_hidden is not None
            last_h = shared_prefix_last_hidden[0, 0].unsqueeze(0).expand(bsz, -1).clone()

        next_logits = self.project_logits(last_h, loras, lora_scale, False).float()  # [B, V]

        gens: list[torch.Generator] = []
        for s in seeds:
            g = torch.Generator(device=self.device)
            g.manual_seed(int(s) & 0x7FFFFFFF)
            gens.append(g)

        generated: list[list[int]] = [[] for _ in range(bsz)]
        raw_bytes_so_far: list[bytearray] = [bytearray() for _ in range(bsz)]
        grammar_active: list[bool] = [grammar is not None and lazy_grammar_trigger is None] * bsz
        grammar_start: list[int] = [0] * bsz
        finish_reason: list[str] = ["length"] * bsz
        done: list[bool] = [False] * bsz
        # Match llama.cpp penalty_last_n = 64 sliding repeat-penalty window
        repeat_window = 64
        real_lens = [p_len + L for L in suf_lens]
        piece_bytes = self.tokenizer.piece_bytes
        eos_ids = self.tokenizer.eos_ids
        greedy = temperature <= 0.0
        lazy_trigger_bytes = (
            lazy_grammar_trigger.encode("utf-8") if lazy_grammar_trigger is not None else None
        )
        stop_bytes_list = [s.encode("utf-8") for s in stop_strings if s]

        def _is_self_delimited_complete_bytes(json_bytes: bytes) -> bool:
            s = json_bytes.rstrip()
            if not s:
                return False
            return s.endswith((b"}", b"]", b'"', b"true", b"false", b"null"))

        # Active-row compaction map: active GPU slot s -> original batch index slot_orig[s]
        slot_orig: list[int] = list(range(bsz))
        active_n = bsz

        for _step in range(max(0, max_tokens)):
            step_toks = [self.tokenizer.bos_id] * active_n

            for s in range(active_n):
                orig = slot_orig[s]
                logits = next_logits[s].clone()
                if repeat_penalty != 1.0:
                    recent_seq = (norm_prompts[orig] + generated[orig])[-repeat_window:]
                    if recent_seq:
                        idx_t = torch.tensor(sorted(set(recent_seq)), device=self.device, dtype=torch.long)
                        vals = logits[idx_t]
                        logits[idx_t] = torch.where(vals < 0, vals * repeat_penalty, vals / repeat_penalty)

                if grammar is not None and grammar_active[orig]:
                    json_prefix = bytes(raw_bytes_so_far[orig][grammar_start[orig] :])
                    if grammar.check_bytes(json_prefix) == ParseState.COMPLETE and _is_self_delimited_complete_bytes(
                        json_prefix
                    ):
                        finish_reason[orig] = "stop"
                        done[orig] = True
                        continue
                    allowed = self._allowed_tokens_for_grammar(
                        logits, grammar, json_prefix, piece_bytes, eos_ids, greedy=greedy
                    )
                    mask = torch.full_like(logits, float("-inf"))
                    mask[allowed] = logits[allowed]
                    logits = mask

                tok_id = self._sample_token(logits, temperature, top_p, top_k, min_p, gens[orig])
                if tok_id in eos_ids:
                    finish_reason[orig] = "stop"
                    done[orig] = True
                    continue

                generated[orig].append(tok_id)
                raw_bytes_so_far[orig].extend(self.tokenizer.token_bytes(tok_id, skip_special=False))

                if grammar is not None and not grammar_active[orig] and lazy_trigger_bytes is not None:
                    trig_idx = raw_bytes_so_far[orig].find(lazy_trigger_bytes)
                    if trig_idx >= 0:
                        grammar_active[orig] = True
                        grammar_start[orig] = trig_idx + len(lazy_trigger_bytes)

                hit_stop = False
                for st_b in stop_bytes_list:
                    stop_idx = raw_bytes_so_far[orig].find(st_b)
                    if stop_idx >= 0:
                        del raw_bytes_so_far[orig][stop_idx:]
                        finish_reason[orig] = "stop"
                        done[orig] = True
                        hit_stop = True
                        break
                if hit_stop:
                    continue

                if grammar is not None and grammar_active[orig]:
                    cur_json = bytes(raw_bytes_so_far[orig][grammar_start[orig] :])
                    if grammar.check_bytes(cur_json) == ParseState.COMPLETE and _is_self_delimited_complete_bytes(
                        cur_json
                    ):
                        finish_reason[orig] = "stop"
                        done[orig] = True
                        continue

                step_toks[s] = tok_id

            # In-place active-row compaction: overwrite finished slots with trailing active slot
            s_idx = 0
            while s_idx < active_n:
                if done[slot_orig[s_idx]]:
                    last = active_n - 1
                    if s_idx != last:
                        for il in range(self.n_layers):
                            k_bufs[il][s_idx, :, :cur_len, :].copy_(k_bufs[il][last, :, :cur_len, :])
                            v_bufs[il][s_idx, :, :cur_len, :].copy_(v_bufs[il][last, :, :cur_len, :])
                        slot_valid[s_idx, :cur_len].copy_(slot_valid[last, :cur_len])
                        slot_pos[s_idx, :cur_len].copy_(slot_pos[last, :cur_len])
                        slot_orig[s_idx] = slot_orig[last]
                        step_toks[s_idx] = step_toks[last]
                    active_n -= 1
                else:
                    s_idx += 1

            if active_n == 0 or _step + 1 >= max_tokens:
                break

            active_q_pos = [
                real_lens[slot_orig[s]] + len(generated[slot_orig[s]]) - 1 for s in range(active_n)
            ]
            step_inp = torch.tensor(step_toks[:active_n], device=self.device, dtype=torch.long)[:, None]
            q_pos_step = torch.tensor(active_q_pos, device=self.device, dtype=torch.long)[:, None]
            slot_valid[:active_n, cur_len] = True
            slot_pos[:active_n, cur_len] = q_pos_step[:, 0]

            # Precompute step RoPE & decode masks ONCE for all layers
            step_rope = {
                th: self._rope(q_pos_step, th) for th in unique_thetas
            }
            total_k_step = cur_len + 1
            if all_valid:
                step_mask_full = None
                swa_k_start = max(0, total_k_step - self.swa_window) if has_swa_layers else 0
                step_mask_swa = None
            else:
                step_mask_full = slot_valid[:active_n, :total_k_step][:, None, None, :]
                if has_swa_layers:
                    # Every valid slot satisfies slot_pos <= slot_index, so j < min_q_pos - swa_window + 1 is always outside SWA!
                    swa_k_start = max(0, min(active_q_pos) - self.swa_window + 1)
                    step_mask_swa = (
                        slot_valid[:active_n, swa_k_start:total_k_step]
                        & ((q_pos_step - slot_pos[:active_n, swa_k_start:total_k_step]) < self.swa_window)
                    )[:, None, None, :]
                else:
                    swa_k_start = 0
                    step_mask_swa = step_mask_full

            h = self.tok_embd.embed_rows(step_inp, self.compute_dtype)
            if self.is_muse_glimmer:
                h = _rms_norm(h, None, self.rms_eps)
            for il, layer in enumerate(self.layers):
                is_swa = layer.is_swa and self.swa_window > 0
                h = self._forward_layer_static(
                    layer,
                    h,
                    step_rope[layer.rope_theta],
                    gqa_rep,
                    loras,
                    lora_scale,
                    k_bufs[il][:active_n],
                    v_bufs[il][:active_n],
                    cur_len,
                    swa_k_start if is_swa else 0,
                    step_mask_swa if is_swa else step_mask_full,
                )
            h = _rms_norm(h, self.output_norm, self.rms_eps)
            cur_len += 1
            next_logits = self.project_logits(h[:, -1, :], loras, lora_scale, False).float()

        return [
            (
                generated[i],
                decode_utf8_drop_incomplete_tail(bytes(raw_bytes_so_far[i])),
                finish_reason[i],
            )
            for i in range(bsz)
        ]

    @torch.no_grad()
    def generate_tokens(
        self,
        prompt_ids: list[int],
        *,
        max_tokens: int,
        temperature: float,
        top_p: float,
        top_k: int,
        min_p: float,
        repeat_penalty: float,
        seed: int,
        stop_strings: list[str],
        loras: dict[str, _LoraParam] | None = None,
        lora_scale: float = 1.0,
        grammar: JsonSchemaPrefixValidator | None = None,
        lazy_grammar_trigger: str | None = None,
    ) -> tuple[list[int], str, str]:
        """Single-sequence generation delegating to :meth:`generate_batch_tokens`."""
        return self.generate_batch_tokens(
            [prompt_ids],
            max_tokens=max_tokens,
            temperature=temperature,
            top_p=top_p,
            top_k=top_k,
            min_p=min_p,
            repeat_penalty=repeat_penalty,
            seeds=[seed],
            stop_strings=stop_strings,
            loras=loras,
            lora_scale=lora_scale,
            grammar=grammar,
            lazy_grammar_trigger=lazy_grammar_trigger,
        )[0]

    def _allowed_tokens_for_grammar(
        self,
        logits: torch.Tensor,
        grammar: JsonSchemaPrefixValidator,
        prefix: bytes,
        piece_bytes: list[bytes],
        eos_ids: set[int],
        *,
        greedy: bool = False,
    ) -> list[int]:
        """The tokens the schema takes after ``prefix``, the likeliest first.

        Raises where there is none: an answer never goes on without its schema.
        """
        vocab = logits.shape[0]
        # Fast top-k scan first (avoids sorting 202K vocab on every decode step)
        k_fast = min(vocab, 64 if greedy else 512)
        top_ids = torch.topk(logits, k_fast).indices.tolist()
        valid: list[int] = []
        for tid in top_ids:
            if tid in eos_ids:
                if grammar.check_bytes(prefix) == ParseState.COMPLETE:
                    valid.append(tid)
                    if greedy:
                        return valid
                continue
            piece = piece_bytes[tid]
            if not piece:
                continue
            if grammar.check_bytes(prefix + piece) != ParseState.INVALID:
                valid.append(tid)
                if greedy:
                    return valid
        if valid:
            return valid

        # Fallback: scan full sorted vocabulary if no top-k candidate matched
        order = torch.argsort(logits, descending=True).tolist() if k_fast < vocab else []
        for tid in order[k_fast:]:
            if tid in eos_ids:
                if grammar.check_bytes(prefix) == ParseState.COMPLETE:
                    valid.append(tid)
                    if greedy:
                        return valid
                continue
            piece = piece_bytes[tid]
            if not piece:
                continue
            if grammar.check_bytes(prefix + piece) != ParseState.INVALID:
                valid.append(tid)
                if greedy or len(valid) >= 32:
                    return valid
        if not valid:
            raise RuntimeError(
                "no token of this model goes on with the answer under its JSON Schema, which so far is "
                + repr(prefix.decode("utf-8", errors="replace"))
            )
        return valid

    def _sample_token(
        self,
        logits: torch.Tensor,
        temperature: float,
        top_p: float,
        top_k: int,
        min_p: float,
        gen: torch.Generator,
    ) -> int:
        # Match llama.cpp sampler chain order: top_k -> top_p -> min_p -> temp -> dist
        if temperature <= 0.0:
            return int(torch.argmax(logits).item())
        work = logits
        neg_inf = torch.tensor(float("-inf"), device=work.device, dtype=work.dtype)
        if top_k > 0 and top_k < work.shape[0]:
            kth = torch.topk(work, top_k).values[-1]
            work = torch.where(work < kth, neg_inf, work)
        if 0.0 < top_p < 1.0:
            base_p = torch.softmax(work, dim=-1)
            sorted_p, sorted_idx = torch.sort(base_p, descending=True)
            cum = torch.cumsum(sorted_p, dim=-1)
            drop = (cum - sorted_p) >= top_p
            drop[0] = False
            drop_mask = torch.zeros_like(drop).scatter_(0, sorted_idx, drop)
            work = torch.where(drop_mask, neg_inf, work)
        if min_p > 0.0:
            base_p = torch.softmax(work, dim=-1)
            max_p = base_p.max()
            work = torch.where(base_p < max_p * min_p, neg_inf, work)
        probs = torch.softmax(work / float(temperature), dim=-1)
        total = probs.sum()
        if not torch.isfinite(total) or total.item() <= 0.0:
            return int(torch.argmax(logits).item())
        probs = probs / total
        return int(torch.multinomial(probs, num_samples=1, generator=gen).item())
