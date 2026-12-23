/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Single-pass fused CUDA SplitMix64 kernels (dropout forward/backward and
 * random_uniform/random_normal draws), loaded at runtime via the NVIDIA CUDA
 * Driver API (libcuda.so.1) from embedded PTX 7.0 (sm_70 forward-compatible
 * across Volta/Turing/Ampere/Ada/Hopper/Blackwell) with zero build-time CUDA
 * toolkit or NVRTC dependency. Returns false to fall back to the bit-identical
 * ATen SplitMix64 path when libcuda.so.1 is unavailable or unsupported. */
#ifndef EAST_DATASCIENCE_NN_CUDA_SPLITMIX_H
#define EAST_DATASCIENCE_NN_CUDA_SPLITMIX_H

#include <torch/torch.h>

#include <cstdint>

namespace east_ds::nn
{

/* True if libcuda.so.1 and the embedded SplitMix64 PTX module are loaded and
 * ready for `device`'s current CUDA context. */
bool cuda_splitmix_available(torch::Device device);

/* Single-pass fused CUDA SplitMix64 dropout forward:
 *   keep[i] = (mix64(row * MIX1 + ((col + 1) * MIX2 + stream)) >> 11) >= threshold
 *   y[i]    = keep[i] ? (x[i] * inv_keep) : 0
 * Optionally writes 1-byte uint8 keep mask to `mask_out` when `save_mask` is
 * true. Expects contiguous CUDA tensors of kFloat32, kFloat64, kBFloat16, or
 * kHalf (and contiguous kUInt8 `mask_out` of the same numel when `save_mask`). */
bool cuda_splitmix_dropout_fwd(const torch::Tensor &x, torch::Tensor &y, torch::Tensor &mask_out,
                               bool save_mask, int64_t row_elems, uint64_t stream,
                               uint64_t threshold, double inv_keep);

/* Single-pass fused CUDA dropout backward:
 *   grad_in[i] = mask[i] ? (grad_out[i] * inv_keep) : 0
 * Expects contiguous CUDA tensors of kFloat32, kFloat64, kBFloat16, or kHalf
 * and contiguous kUInt8 `mask` of the same numel. */
bool cuda_splitmix_dropout_bwd(const torch::Tensor &grad_out, const torch::Tensor &mask,
                               torch::Tensor &grad_in, double inv_keep);

/* Single-pass fused CUDA SplitMix64 uniform draw in [0, 1) directly to a
 * contiguous CUDA kFloat32 or kFloat64 tensor. `keys` may be undefined (uses
 * row index 0..rows-1) or a contiguous CUDA kInt64 [rows] tensor. */
bool cuda_splitmix_draw_uniform(const torch::Tensor &keys, torch::Tensor &out, int64_t row_elems,
                                uint64_t stream);

/* Single-pass fused CUDA SplitMix64 generation of (u1, u2) f64 tensors for
 * Box-Muller normal draws, eliminating all intermediate int64 tensors/launches.
 * `keys` may be undefined or a contiguous CUDA kInt64 [rows] tensor; `u1` and
 * `u2` must be contiguous CUDA kFloat64 tensors of the same numel. */
bool cuda_splitmix_draw_normal_u12(const torch::Tensor &keys, torch::Tensor &u1, torch::Tensor &u2,
                                   int64_t row_elems, uint64_t stream);

} // namespace east_ds::nn

#endif
