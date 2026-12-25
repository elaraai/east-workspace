#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Fused Triton W4A16 ``Q4_K`` linear and dequantization kernels for CUDA GPUs.

Eliminates both BF16 weight materialization AND uncoalesced strided byte reads
when running 30B-class GGUF ``Q4_K`` checkpoints on Blackwell / Hopper / Ada GPUs:

- Coalesced layout ``w_col`` (``[n_blocks_k, 144, N]`` ``uint8``):
  Permuting ``[N, n_blocks_k, 144] -> [n_blocks_k, 144, N]`` once at load time
  makes every warp load across ``BLOCK_N`` rows a contiguous 128-bit vectorized
  GDDR7/HBM cache-line read and loads ``qs`` directly in ``[32, BLOCK_N]``
  Tensor-Core orientation (no ``tl.trans`` in the inner K loop).
- Small-batch decode (``M < 192`` or ``out_dim > 32768``):
  Fused W4A16 Split-K Tensor-Core GEMM with ``BLOCK_N = 64`` (or ``128`` for
  large vocab heads) saturates all 110+ SMs even on narrow projections
  (``k_proj``, ``v_proj``, ``q_proj``, ``attn_gate``, ``o_proj``, ``ffn_down``).
- Large-batch prefill / SFT / GRPO (``M >= 192`` and ``out_dim <= 32768``):
  Single-pass coalesced dequantizer ``triton_q4k_dequant_coalesced_t`` followed
  by native cuBLAS BF16 Tensor-Core ``torch.matmul`` avoids re-dequantizing the
  weight matrix across ``ceil(M / 64)`` row tiles.
"""

from __future__ import annotations

from typing import Any

import torch

_TRITON_AVAILABLE = False
try:
    import triton  # type: ignore[import-untyped]
    import triton.language as tl  # type: ignore[import-untyped]

    _TRITON_AVAILABLE = True
except Exception:  # pragma: no cover - CPU-only / non-Triton environments
    triton = None  # type: ignore[assignment]
    tl = None  # type: ignore[assignment]


def pack_q4k_coalesced(raw_u8: torch.Tensor, out_dim: int, in_dim: int) -> torch.Tensor:
    """Permute row-major ``[N, K/256, 144]`` Q4_K bytes to coalesced ``[K/256, 144, N]``."""
    n_blocks_k = in_dim // 256
    return raw_u8.reshape(out_dim, n_blocks_k, 144).permute(1, 2, 0).contiguous()


if _TRITON_AVAILABLE:

    @triton.jit
    def _unpack_q4k_scale_min_col(
        w_col_ptr,
        base,
        stride_b,
        n_mask,
        d,
        dmin,
        g: tl.constexpr,
        N_ALIGNED: tl.constexpr,
    ):
        """Coalesced scale/min unpack along ``offs_n`` for group ``g in {0,1,2,3}``."""
        if N_ALIGNED:
            if g == 0:
                s0 = tl.load(w_col_ptr + base + 4 * stride_b) & 63
                s1 = tl.load(w_col_ptr + base + 5 * stride_b) & 63
                m0 = tl.load(w_col_ptr + base + 8 * stride_b) & 63
                m1 = tl.load(w_col_ptr + base + 9 * stride_b) & 63
            elif g == 1:
                s0 = tl.load(w_col_ptr + base + 6 * stride_b) & 63
                s1 = tl.load(w_col_ptr + base + 7 * stride_b) & 63
                m0 = tl.load(w_col_ptr + base + 10 * stride_b) & 63
                m1 = tl.load(w_col_ptr + base + 11 * stride_b) & 63
            elif g == 2:
                b8 = tl.load(w_col_ptr + base + 12 * stride_b)
                b9 = tl.load(w_col_ptr + base + 13 * stride_b)
                b0 = tl.load(w_col_ptr + base + 4 * stride_b)
                b1 = tl.load(w_col_ptr + base + 5 * stride_b)
                b4 = tl.load(w_col_ptr + base + 8 * stride_b)
                b5 = tl.load(w_col_ptr + base + 9 * stride_b)
                s0 = (b8 & 0x0F) | ((b0 >> 6) << 4)
                s1 = (b9 & 0x0F) | ((b1 >> 6) << 4)
                m0 = (b8 >> 4) | ((b4 >> 6) << 4)
                m1 = (b9 >> 4) | ((b5 >> 6) << 4)
            else:
                b10 = tl.load(w_col_ptr + base + 14 * stride_b)
                b11 = tl.load(w_col_ptr + base + 15 * stride_b)
                b2 = tl.load(w_col_ptr + base + 6 * stride_b)
                b3 = tl.load(w_col_ptr + base + 7 * stride_b)
                b6 = tl.load(w_col_ptr + base + 10 * stride_b)
                b7 = tl.load(w_col_ptr + base + 11 * stride_b)
                s0 = (b10 & 0x0F) | ((b2 >> 6) << 4)
                s1 = (b11 & 0x0F) | ((b3 >> 6) << 4)
                m0 = (b10 >> 4) | ((b6 >> 6) << 4)
                m1 = (b11 >> 4) | ((b7 >> 6) << 4)
        else:
            if g == 0:
                s0 = tl.load(w_col_ptr + base + 4 * stride_b, mask=n_mask, other=0) & 63
                s1 = tl.load(w_col_ptr + base + 5 * stride_b, mask=n_mask, other=0) & 63
                m0 = tl.load(w_col_ptr + base + 8 * stride_b, mask=n_mask, other=0) & 63
                m1 = tl.load(w_col_ptr + base + 9 * stride_b, mask=n_mask, other=0) & 63
            elif g == 1:
                s0 = tl.load(w_col_ptr + base + 6 * stride_b, mask=n_mask, other=0) & 63
                s1 = tl.load(w_col_ptr + base + 7 * stride_b, mask=n_mask, other=0) & 63
                m0 = tl.load(w_col_ptr + base + 10 * stride_b, mask=n_mask, other=0) & 63
                m1 = tl.load(w_col_ptr + base + 11 * stride_b, mask=n_mask, other=0) & 63
            elif g == 2:
                b8 = tl.load(w_col_ptr + base + 12 * stride_b, mask=n_mask, other=0)
                b9 = tl.load(w_col_ptr + base + 13 * stride_b, mask=n_mask, other=0)
                b0 = tl.load(w_col_ptr + base + 4 * stride_b, mask=n_mask, other=0)
                b1 = tl.load(w_col_ptr + base + 5 * stride_b, mask=n_mask, other=0)
                b4 = tl.load(w_col_ptr + base + 8 * stride_b, mask=n_mask, other=0)
                b5 = tl.load(w_col_ptr + base + 9 * stride_b, mask=n_mask, other=0)
                s0 = (b8 & 0x0F) | ((b0 >> 6) << 4)
                s1 = (b9 & 0x0F) | ((b1 >> 6) << 4)
                m0 = (b8 >> 4) | ((b4 >> 6) << 4)
                m1 = (b9 >> 4) | ((b5 >> 6) << 4)
            else:
                b10 = tl.load(w_col_ptr + base + 14 * stride_b, mask=n_mask, other=0)
                b11 = tl.load(w_col_ptr + base + 15 * stride_b, mask=n_mask, other=0)
                b2 = tl.load(w_col_ptr + base + 6 * stride_b, mask=n_mask, other=0)
                b3 = tl.load(w_col_ptr + base + 7 * stride_b, mask=n_mask, other=0)
                b6 = tl.load(w_col_ptr + base + 10 * stride_b, mask=n_mask, other=0)
                b7 = tl.load(w_col_ptr + base + 11 * stride_b, mask=n_mask, other=0)
                s0 = (b10 & 0x0F) | ((b2 >> 6) << 4)
                s1 = (b11 & 0x0F) | ((b3 >> 6) << 4)
                m0 = (b10 >> 4) | ((b6 >> 6) << 4)
                m1 = (b11 >> 4) | ((b7 >> 6) << 4)

        return (
            s0.to(tl.float32) * d,
            m0.to(tl.float32) * dmin,
            s1.to(tl.float32) * d,
            m1.to(tl.float32) * dmin,
        )

    @triton.jit
    def _q4k_gemm_coalesced_kernel(
        x_ptr,
        w_col_ptr,
        out_ptr,
        M,
        N,
        stride_xm,
        stride_xk,
        stride_ok,
        stride_om,
        stride_on,
        n_blocks_k,
        BLOCK_M: tl.constexpr,
        BLOCK_N: tl.constexpr,
        SPLIT_K: tl.constexpr,
        N_ALIGNED: tl.constexpr,
    ):
        """100% coalesced W4A16 Split-K GEMM: ``y[M, N] = x[M, K] @ dequant(w_col[K/256, 144, N])``."""
        pid_m = tl.program_id(0)
        pid_n = tl.program_id(1)
        pid_k = tl.program_id(2)

        offs_m = pid_m * BLOCK_M + tl.arange(0, BLOCK_M)
        offs_n = tl.max_contiguous(tl.multiple_of(pid_n * BLOCK_N + tl.arange(0, BLOCK_N), BLOCK_N), BLOCK_N)
        offs_32 = tl.arange(0, 32)
        m_mask = offs_m < M
        n_mask = offs_n < N

        # Preserve Triton's automatic divisibility_16 specialization on kernel arg N!
        stride_b = N.to(tl.int64)
        offs_n64 = offs_n.to(tl.int64)
        offs_m64 = offs_m.to(tl.int64)
        acc = tl.zeros((BLOCK_M, BLOCK_N), dtype=tl.float32)
        in_dtype = x_ptr.dtype.element_ty

        blks_per_split = (n_blocks_k + SPLIT_K - 1) // SPLIT_K
        blk_start = pid_k * blks_per_split
        blk_end = tl.minimum(blk_start + blks_per_split, n_blocks_k)

        for blk in range(blk_start, blk_end):
            blk_off = blk * tl.full((), 144, dtype=tl.int64)
            base = blk_off * stride_b + offs_n64

            if N_ALIGNED:
                d0 = tl.load(w_col_ptr + base + 0 * stride_b).to(tl.uint16)
                d1 = tl.load(w_col_ptr + base + 1 * stride_b).to(tl.uint16)
                dm0 = tl.load(w_col_ptr + base + 2 * stride_b).to(tl.uint16)
                dm1 = tl.load(w_col_ptr + base + 3 * stride_b).to(tl.uint16)
            else:
                d0 = tl.load(w_col_ptr + base + 0 * stride_b, mask=n_mask, other=0).to(tl.uint16)
                d1 = tl.load(w_col_ptr + base + 1 * stride_b, mask=n_mask, other=0).to(tl.uint16)
                dm0 = tl.load(w_col_ptr + base + 2 * stride_b, mask=n_mask, other=0).to(tl.uint16)
                dm1 = tl.load(w_col_ptr + base + 3 * stride_b, mask=n_mask, other=0).to(tl.uint16)
            d = (d0 | (d1 << 8)).to(tl.float16, bitcast=True).to(tl.float32)
            dmin = (dm0 | (dm1 << 8)).to(tl.float16, bitcast=True).to(tl.float32)

            k_blk = blk * 256
            for g in tl.static_range(4):
                sc_lo, mn_lo, sc_hi, mn_hi = _unpack_q4k_scale_min_col(
                    w_col_ptr, base, stride_b, n_mask, d, dmin, g, N_ALIGNED
                )
                qs_rows = (blk_off + (16 + 32 * g) + offs_32.to(tl.int64))[:, None] * stride_b
                if N_ALIGNED:
                    qs = tl.load(w_col_ptr + qs_rows + offs_n64[None, :])
                else:
                    qs = tl.load(
                        w_col_ptr + qs_rows + offs_n64[None, :],
                        mask=n_mask[None, :],
                        other=0,
                    )
                # qs is already [32, BLOCK_N] — zero transpose needed!
                w_lo = (sc_lo[None, :] * (qs & 0x0F).to(tl.float32) - mn_lo[None, :]).to(in_dtype)
                k_lo = k_blk + 64 * g + offs_32
                x_lo = tl.load(
                    x_ptr + offs_m64[:, None] * stride_xm + k_lo[None, :] * stride_xk,
                    mask=m_mask[:, None],
                    other=0.0,
                )
                acc = tl.dot(x_lo, w_lo, acc)

                w_hi = (sc_hi[None, :] * (qs >> 4).to(tl.float32) - mn_hi[None, :]).to(in_dtype)
                k_hi = k_blk + 64 * g + 32 + offs_32
                x_hi = tl.load(
                    x_ptr + offs_m64[:, None] * stride_xm + k_hi[None, :] * stride_xk,
                    mask=m_mask[:, None],
                    other=0.0,
                )
                acc = tl.dot(x_hi, w_hi, acc)

        out_base = out_ptr + pid_k.to(tl.int64) * stride_ok
        out_ptrs = out_base + offs_m64[:, None] * stride_om + offs_n64[None, :] * stride_on
        out_val = acc if SPLIT_K > 1 else acc.to(in_dtype)
        if N_ALIGNED:
            tl.store(out_ptrs, out_val, mask=m_mask[:, None])
        else:
            tl.store(out_ptrs, out_val, mask=m_mask[:, None] & n_mask[None, :])

    @triton.jit
    def _q4k_dequant_coalesced_t_kernel(
        w_col_ptr,
        out_t_ptr,
        N,
        n_blocks_k,
        BLOCK_N: tl.constexpr,
        N_ALIGNED: tl.constexpr,
    ):
        """Coalesced dequantizer ``w_col[K/256, 144, N] -> out_t[K, N]`` (100% coalesced R/W)."""
        pid_blk = tl.program_id(0)
        pid_n = tl.program_id(1)

        offs_n = tl.max_contiguous(tl.multiple_of(pid_n * BLOCK_N + tl.arange(0, BLOCK_N), BLOCK_N), BLOCK_N)
        offs_32 = tl.arange(0, 32)
        n_mask = offs_n < N
        stride_b = N.to(tl.int64)
        offs_n64 = offs_n.to(tl.int64)

        blk_off = pid_blk.to(tl.int64) * 144
        base = blk_off * stride_b + offs_n64
        out_dtype = out_t_ptr.dtype.element_ty

        if N_ALIGNED:
            d0 = tl.load(w_col_ptr + base + 0 * stride_b).to(tl.uint16)
            d1 = tl.load(w_col_ptr + base + 1 * stride_b).to(tl.uint16)
            dm0 = tl.load(w_col_ptr + base + 2 * stride_b).to(tl.uint16)
            dm1 = tl.load(w_col_ptr + base + 3 * stride_b).to(tl.uint16)
        else:
            d0 = tl.load(w_col_ptr + base + 0 * stride_b, mask=n_mask, other=0).to(tl.uint16)
            d1 = tl.load(w_col_ptr + base + 1 * stride_b, mask=n_mask, other=0).to(tl.uint16)
            dm0 = tl.load(w_col_ptr + base + 2 * stride_b, mask=n_mask, other=0).to(tl.uint16)
            dm1 = tl.load(w_col_ptr + base + 3 * stride_b, mask=n_mask, other=0).to(tl.uint16)
        d = (d0 | (d1 << 8)).to(tl.float16, bitcast=True).to(tl.float32)
        dmin = (dm0 | (dm1 << 8)).to(tl.float16, bitcast=True).to(tl.float32)

        k_base = pid_blk.to(tl.int64) * 256
        for g in tl.static_range(4):
            sc_lo, mn_lo, sc_hi, mn_hi = _unpack_q4k_scale_min_col(
                w_col_ptr, base, stride_b, n_mask, d, dmin, g, N_ALIGNED
            )
            qs_rows = (blk_off + (16 + 32 * g) + offs_32.to(tl.int64))[:, None] * stride_b
            if N_ALIGNED:
                qs = tl.load(w_col_ptr + qs_rows + offs_n64[None, :])
            else:
                qs = tl.load(
                    w_col_ptr + qs_rows + offs_n64[None, :],
                    mask=n_mask[None, :],
                    other=0,
                )
            w_lo = (sc_lo[None, :] * (qs & 0x0F).to(tl.float32) - mn_lo[None, :]).to(out_dtype)
            w_hi = (sc_hi[None, :] * (qs >> 4).to(tl.float32) - mn_hi[None, :]).to(out_dtype)

            out_lo = (k_base + 64 * g + offs_32.to(tl.int64))[:, None] * stride_b + offs_n64[None, :]
            out_hi = (k_base + 64 * g + 32 + offs_32.to(tl.int64))[:, None] * stride_b + offs_n64[None, :]
            if N_ALIGNED:
                tl.store(out_t_ptr + out_lo, w_lo)
                tl.store(out_t_ptr + out_hi, w_hi)
            else:
                tl.store(out_t_ptr + out_lo, w_lo, mask=n_mask[None, :])
                tl.store(out_t_ptr + out_hi, w_hi, mask=n_mask[None, :])

    @triton.jit
    def _q4k_dequant_rowmajor_kernel(
        raw_ptr,
        out_ptr,
        n_blocks,
        BLOCK_B: tl.constexpr,
    ):
        """Single-launch row-major ``Q4_K`` dequantizer (used for embedding row lookup)."""
        pid = tl.program_id(0)
        offs_b = pid * BLOCK_B + tl.arange(0, BLOCK_B)
        b_mask = offs_b < n_blocks
        offs_32 = tl.arange(0, 32)
        blk_base = offs_b.to(tl.int64) * 144
        out_base = offs_b.to(tl.int64) * 256
        out_dtype = out_ptr.dtype.element_ty

        d0 = tl.load(raw_ptr + blk_base + 0, mask=b_mask, other=0).to(tl.uint16)
        d1 = tl.load(raw_ptr + blk_base + 1, mask=b_mask, other=0).to(tl.uint16)
        d = (d0 | (d1 << 8)).to(tl.float16, bitcast=True).to(tl.float32)

        dm0 = tl.load(raw_ptr + blk_base + 2, mask=b_mask, other=0).to(tl.uint16)
        dm1 = tl.load(raw_ptr + blk_base + 3, mask=b_mask, other=0).to(tl.uint16)
        dmin = (dm0 | (dm1 << 8)).to(tl.float16, bitcast=True).to(tl.float32)

        for g in tl.static_range(4):
            sc_lo, mn_lo, sc_hi, mn_hi = _unpack_q4k_scale_min_col(
                raw_ptr, blk_base, tl.full((), 1, dtype=tl.int64), b_mask, d, dmin, g, False
            )
            qs = tl.load(
                raw_ptr + blk_base[:, None] + (16 + 32 * g) + offs_32[None, :],
                mask=b_mask[:, None],
                other=0,
            )
            w_lo = (sc_lo[:, None] * (qs & 0x0F).to(tl.float32) - mn_lo[:, None]).to(out_dtype)
            w_hi = (sc_hi[:, None] * (qs >> 4).to(tl.float32) - mn_hi[:, None]).to(out_dtype)
            tl.store(out_ptr + out_base[:, None] + (64 * g) + offs_32[None, :], w_lo, mask=b_mask[:, None])
            tl.store(out_ptr + out_base[:, None] + (64 * g + 32) + offs_32[None, :], w_hi, mask=b_mask[:, None])


def triton_q4k_available() -> bool:
    return _TRITON_AVAILABLE


def triton_q4k_dequant(raw_u8: torch.Tensor, shape: tuple[int, ...], dtype: torch.dtype) -> torch.Tensor:
    """Dequantize row-major ``Q4_K`` ``uint8`` bytes into ``shape`` in one Triton launch."""
    numel = 1
    for d in shape:
        numel *= d
    n_blocks = numel // 256
    out = torch.empty((n_blocks, 256), device=raw_u8.device, dtype=dtype)
    block_b = 16
    grid = (triton.cdiv(n_blocks, block_b),)
    _q4k_dequant_rowmajor_kernel[grid](raw_u8.contiguous(), out, n_blocks, BLOCK_B=block_b, num_warps=4)
    return out.reshape(shape)


def triton_q4k_dequant_coalesced_t(
    w_col: torch.Tensor, out_dim: int, in_dim: int, dtype: torch.dtype
) -> torch.Tensor:
    """Dequantize coalesced ``w_col[K/256, 144, N]`` directly into ``W^T [K, N]``."""
    n_blocks_k = in_dim // 256
    out_t = torch.empty((in_dim, out_dim), device=w_col.device, dtype=dtype)
    block_n = 128 if out_dim >= 128 else 64
    n_aligned = (out_dim % block_n) == 0
    grid = (n_blocks_k, triton.cdiv(out_dim, block_n))
    _q4k_dequant_coalesced_t_kernel[grid](
        w_col, out_t, out_dim, n_blocks_k, BLOCK_N=block_n, N_ALIGNED=n_aligned, num_warps=4
    )
    return out_t


def _choose_split_k(grid_m: int, grid_n: int, n_blocks_k: int) -> int:
    """Pick Split-K factor so narrow projections saturate all 100+ SMs on decode."""
    target_ctas = 220
    base_ctas = max(1, grid_m * grid_n)
    if base_ctas >= target_ctas or n_blocks_k < 4:
        return 1
    want = (target_ctas + base_ctas - 1) // base_ctas
    # Restrict to clean powers of 2 in {1, 2, 4, 8} so Triton caches at most 4 specializations!
    max_split = min(8, n_blocks_k // 2)
    for cand in (8, 4, 2):
        if cand <= max_split and cand <= want * 2 and (want >= cand or cand == 2):
            return cand
    return 1


def _triton_q4k_gemm_coalesced_2d(
    x_2d: torch.Tensor,
    w_col: torch.Tensor,
    out_dim: int,
    in_dim: int,
    *,
    force_split_k: int | None = None,
) -> torch.Tensor:
    m, k = x_2d.shape
    assert k == in_dim and in_dim % 256 == 0
    x_c = x_2d.contiguous()

    # Large-batch crossover (prefill, SFT, GRPO log-probs): dequantize ONCE + cuBLAS Tensor Cores!
    if force_split_k is None and m >= 192 and out_dim <= 32768:
        w_t = triton_q4k_dequant_coalesced_t(w_col, out_dim, in_dim, x_c.dtype)
        return torch.matmul(x_c, w_t)

    n_blocks_k = in_dim // 256
    if m <= 16:
        block_m = 16
    elif m <= 64:
        block_m = 32
    else:
        block_m = 64

    # Use BLOCK_N = 64 for regular projections (2x SM parallelism + half the register footprint);
    # keep BLOCK_N = 128 for huge vocab heads (`output.weight`) where grid_n is already > 1000.
    block_n = 128 if out_dim > 32768 else 64
    warps = 4 if (block_m <= 32 or block_n <= 64) else 8
    grid_m = triton.cdiv(m, block_m)
    grid_n = triton.cdiv(out_dim, block_n)
    split_k = (
        max(1, min(8, force_split_k))
        if force_split_k is not None
        else _choose_split_k(grid_m, grid_n, n_blocks_k)
    )
    n_aligned = (out_dim % block_n) == 0

    if split_k > 1:
        part = torch.empty((split_k, m, out_dim), device=x_c.device, dtype=torch.float32)
        grid = (grid_m, grid_n, split_k)
        _q4k_gemm_coalesced_kernel[grid](
            x_c,
            w_col,
            part,
            m,
            out_dim,
            x_c.stride(0),
            x_c.stride(1),
            part.stride(0),
            part.stride(1),
            part.stride(2),
            n_blocks_k,
            BLOCK_M=block_m,
            BLOCK_N=block_n,
            SPLIT_K=split_k,
            N_ALIGNED=n_aligned,
            num_warps=warps,
            num_stages=2,
        )
        return part.sum(dim=0).to(x_c.dtype)

    y = torch.empty((m, out_dim), device=x_c.device, dtype=x_c.dtype)
    grid = (grid_m, grid_n, 1)
    _q4k_gemm_coalesced_kernel[grid](
        x_c,
        w_col,
        y,
        m,
        out_dim,
        x_c.stride(0),
        x_c.stride(1),
        0,
        y.stride(0),
        y.stride(1),
        n_blocks_k,
        BLOCK_M=block_m,
        BLOCK_N=block_n,
        SPLIT_K=1,
        N_ALIGNED=n_aligned,
        num_warps=warps,
        num_stages=2,
    )
    return y


class _Q4KCoalescedLinearFn(torch.autograd.Function):
    """Autograd-compatible frozen-weight coalesced Q4_K linear op for fast SFT & GRPO."""

    @staticmethod
    def forward(  # type: ignore[override]
        ctx: Any,
        x: torch.Tensor,
        w_col: torch.Tensor,
        out_dim: int,
        in_dim: int,
    ) -> torch.Tensor:
        ctx.save_for_backward(w_col)
        ctx.out_dim = out_dim
        ctx.in_dim = in_dim
        orig_shape = x.shape[:-1]
        y_2d = _triton_q4k_gemm_coalesced_2d(x.reshape(-1, in_dim), w_col, out_dim, in_dim)
        return y_2d.reshape(*orig_shape, out_dim)

    @staticmethod
    def backward(ctx: Any, grad_out: torch.Tensor) -> tuple[torch.Tensor | None, None, None, None]:  # type: ignore[override]
        if not ctx.needs_input_grad[0]:
            return None, None, None, None
        (w_col,) = ctx.saved_tensors
        w_t = triton_q4k_dequant_coalesced_t(w_col, ctx.out_dim, ctx.in_dim, grad_out.dtype)
        # w_t is [K, N], so w_t.t() is a zero-copy view [N, K] for grad_out @ W
        grad_x = torch.matmul(grad_out, w_t.t())
        return grad_x, None, None, None


def triton_q4k_linear_coalesced(
    x: torch.Tensor, w_col: torch.Tensor, out_dim: int, in_dim: int
) -> torch.Tensor:
    """Coalesced fused W4A16 ``Q4_K`` projection ``x @ W^T`` (autograd-compatible)."""
    if x.requires_grad:
        return _Q4KCoalescedLinearFn.apply(x, w_col, out_dim, in_dim)  # type: ignore[return-value]
    orig_shape = x.shape[:-1]
    y_2d = _triton_q4k_gemm_coalesced_2d(x.reshape(-1, in_dim), w_col, out_dim, in_dim)
    return y_2d.reshape(*orig_shape, out_dim)
