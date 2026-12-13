/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
#include "cuda_splitmix.h"

#if defined(__linux__)

#include <ATen/DeviceAccelerator.h>
#include <ATen/DeviceGuard.h>
#include <dlfcn.h>

#include <algorithm>
#include <mutex>
#include <unordered_map>

#endif

namespace east_ds::nn
{

#if defined(__linux__)

namespace
{

using CUresult = int;
using CUcontext = void *;
using CUmodule = void *;
using CUfunction = void *;
using CUstream = void *;

constexpr CUresult CUDA_SUCCESS_CODE = 0;

struct CudaDriver {
    CUresult (*cuCtxGetCurrent)(CUcontext *) = nullptr;
    CUresult (*cuModuleLoadData)(CUmodule *, const void *) = nullptr;
    CUresult (*cuModuleUnload)(CUmodule) = nullptr;
    CUresult (*cuModuleGetFunction)(CUfunction *, CUmodule, const char *) = nullptr;
    CUresult (*cuLaunchKernel)(CUfunction, unsigned int, unsigned int, unsigned int, unsigned int,
                               unsigned int, unsigned int, unsigned int, CUstream, void **,
                               void **) = nullptr;
    bool ready = false;
};

const CudaDriver &driver()
{
    static CudaDriver d = [] {
        CudaDriver out;
        void *handle = dlopen("libcuda.so.1", RTLD_LAZY | RTLD_LOCAL);
        if (!handle) return out;
        out.cuCtxGetCurrent =
            reinterpret_cast<decltype(out.cuCtxGetCurrent)>(dlsym(handle, "cuCtxGetCurrent"));
        out.cuModuleLoadData =
            reinterpret_cast<decltype(out.cuModuleLoadData)>(dlsym(handle, "cuModuleLoadData"));
        out.cuModuleUnload =
            reinterpret_cast<decltype(out.cuModuleUnload)>(dlsym(handle, "cuModuleUnload"));
        out.cuModuleGetFunction = reinterpret_cast<decltype(out.cuModuleGetFunction)>(
            dlsym(handle, "cuModuleGetFunction"));
        out.cuLaunchKernel =
            reinterpret_cast<decltype(out.cuLaunchKernel)>(dlsym(handle, "cuLaunchKernel"));
        out.ready = out.cuCtxGetCurrent && out.cuModuleLoadData && out.cuModuleGetFunction &&
                    out.cuLaunchKernel;
        return out;
    }();
    return d;
}

/* Embedded PTX 7.0 (.target sm_70, .address_size 64): forward-compatible across
 * Volta, Turing, Ampere, Ada, Hopper, and Blackwell via the NVIDIA CUDA driver
 * JIT compiler. Uses portable 32-bit RNE bf16 conversion (identical to
 * c10::detail::round_to_nearest_even) and sm_53+ hardware cvt.rn.f16.f32. */
// clang-format off
static const char kSplitMixPtx[] = R"PTX(
.version 7.0
.target sm_70
.address_size 64

.visible .entry splitmix_dropout_fwd_f32(
    .param .u64 p_x,
    .param .u64 p_y,
    .param .u64 p_mask,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream,
    .param .u64 p_thresh,
    .param .f32 p_inv,
    .param .u32 p_wmask
)
{
    .reg .pred %p_done, %p_slow, %p_keep, %p_wm;
    .reg .u16 %rs_keep;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32, %r_wmask;
    .reg .u64 %rd_x, %rd_y, %rd_mask, %rd_n, %rd_row_elems, %rd_stream, %rd_thresh;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f32 %inv, %f_x, %f_s, %f_y;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    ld.param.u64 %rd_thresh, [p_thresh];
    ld.param.f32 %inv, [p_inv];
    ld.param.u32 %r_wmask, [p_wmask];
    setp.ne.u32 %p_wm, %r_wmask, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_row, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;
    shr.u64 %rd_top, %rd_z, 11;
    setp.ge.u64 %p_keep, %rd_top, %rd_thresh;

    @!%p_wm bra SKIP_MASK;
    selp.u16 %rs_keep, 1, 0, %p_keep;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    st.global.u8 [%rd_mp], %rs_keep;
SKIP_MASK:
    shl.b64 %rd_off, %rd_idx, 2;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.f32 %f_x, [%rd_xp];
    mul.rn.f32 %f_s, %f_x, %inv;
    selp.f32 %f_y, %f_s, 0f00000000, %p_keep;
    st.global.f32 [%rd_yp], %f_y;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_fwd_f64(
    .param .u64 p_x,
    .param .u64 p_y,
    .param .u64 p_mask,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream,
    .param .u64 p_thresh,
    .param .f64 p_inv,
    .param .u32 p_wmask
)
{
    .reg .pred %p_done, %p_slow, %p_keep, %p_wm;
    .reg .u16 %rs_keep;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32, %r_wmask;
    .reg .u64 %rd_x, %rd_y, %rd_mask, %rd_n, %rd_row_elems, %rd_stream, %rd_thresh;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f64 %inv, %fd_x, %fd_s, %fd_y;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    ld.param.u64 %rd_thresh, [p_thresh];
    ld.param.f64 %inv, [p_inv];
    ld.param.u32 %r_wmask, [p_wmask];
    setp.ne.u32 %p_wm, %r_wmask, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_row, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;
    shr.u64 %rd_top, %rd_z, 11;
    setp.ge.u64 %p_keep, %rd_top, %rd_thresh;

    @!%p_wm bra SKIP_MASK;
    selp.u16 %rs_keep, 1, 0, %p_keep;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    st.global.u8 [%rd_mp], %rs_keep;
SKIP_MASK:
    shl.b64 %rd_off, %rd_idx, 3;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.f64 %fd_x, [%rd_xp];
    mul.rn.f64 %fd_s, %fd_x, %inv;
    selp.f64 %fd_y, %fd_s, 0d0000000000000000, %p_keep;
    st.global.f64 [%rd_yp], %fd_y;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_fwd_bf16(
    .param .u64 p_x,
    .param .u64 p_y,
    .param .u64 p_mask,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream,
    .param .u64 p_thresh,
    .param .f32 p_inv,
    .param .u32 p_wmask
)
{
    .reg .pred %p_done, %p_slow, %p_keep, %p_wm, %p_nan;
    .reg .u16 %rs_keep, %rs_x, %rs_y;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32, %r_wmask;
    .reg .u32 %r_u, %r_abs, %r_lsb, %r_bias, %r_rnd, %r_bf;
    .reg .u64 %rd_x, %rd_y, %rd_mask, %rd_n, %rd_row_elems, %rd_stream, %rd_thresh;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f32 %inv, %f_x, %f_s;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    ld.param.u64 %rd_thresh, [p_thresh];
    ld.param.f32 %inv, [p_inv];
    ld.param.u32 %r_wmask, [p_wmask];
    setp.ne.u32 %p_wm, %r_wmask, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_row, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;
    shr.u64 %rd_top, %rd_z, 11;
    setp.ge.u64 %p_keep, %rd_top, %rd_thresh;

    @!%p_wm bra SKIP_MASK;
    selp.u16 %rs_keep, 1, 0, %p_keep;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    st.global.u8 [%rd_mp], %rs_keep;
SKIP_MASK:
    shl.b64 %rd_off, %rd_idx, 1;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.u16 %rs_x, [%rd_xp];
    cvt.u32.u16 %r_u, %rs_x;
    shl.b32 %r_u, %r_u, 16;
    mov.b32 %f_x, %r_u;
    mul.rn.f32 %f_s, %f_x, %inv;
    mov.b32 %r_u, %f_s;
    and.b32 %r_abs, %r_u, 0x7FFFFFFF;
    setp.gt.u32 %p_nan, %r_abs, 0x7F800000;
    shr.u32 %r_lsb, %r_u, 16;
    and.b32 %r_lsb, %r_lsb, 1;
    add.u32 %r_bias, %r_lsb, 0x7FFF;
    add.u32 %r_rnd, %r_u, %r_bias;
    shr.u32 %r_bf, %r_rnd, 16;
    selp.u32 %r_bf, 0x7FC0, %r_bf, %p_nan;
    selp.u32 %r_bf, %r_bf, 0, %p_keep;
    cvt.u16.u32 %rs_y, %r_bf;
    st.global.u16 [%rd_yp], %rs_y;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_fwd_f16(
    .param .u64 p_x,
    .param .u64 p_y,
    .param .u64 p_mask,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream,
    .param .u64 p_thresh,
    .param .f32 p_inv,
    .param .u32 p_wmask
)
{
    .reg .pred %p_done, %p_slow, %p_keep, %p_wm;
    .reg .u16 %rs_keep;
    .reg .b16 %h_x, %h_s, %h_y;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32, %r_wmask;
    .reg .u64 %rd_x, %rd_y, %rd_mask, %rd_n, %rd_row_elems, %rd_stream, %rd_thresh;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f32 %inv, %f_x, %f_s;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    ld.param.u64 %rd_thresh, [p_thresh];
    ld.param.f32 %inv, [p_inv];
    ld.param.u32 %r_wmask, [p_wmask];
    setp.ne.u32 %p_wm, %r_wmask, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_row, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;
    shr.u64 %rd_top, %rd_z, 11;
    setp.ge.u64 %p_keep, %rd_top, %rd_thresh;

    @!%p_wm bra SKIP_MASK;
    selp.u16 %rs_keep, 1, 0, %p_keep;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    st.global.u8 [%rd_mp], %rs_keep;
SKIP_MASK:
    shl.b64 %rd_off, %rd_idx, 1;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.b16 %h_x, [%rd_xp];
    cvt.f32.f16 %f_x, %h_x;
    mul.rn.f32 %f_s, %f_x, %inv;
    cvt.rn.f16.f32 %h_s, %f_s;
    selp.b16 %h_y, %h_s, 0, %p_keep;
    st.global.b16 [%rd_yp], %h_y;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_bwd_f32(
    .param .u64 p_x,
    .param .u64 p_mask,
    .param .u64 p_y,
    .param .u64 p_n,
    .param .f32 p_inv
)
{
    .reg .pred %p_done, %p_keep;
    .reg .u16 %rs_m;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid;
    .reg .u64 %rd_x, %rd_mask, %rd_y, %rd_n, %rd_tid, %rd_idx, %rd_stride;
    .reg .u64 %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f32 %inv, %f_x, %f_s, %f_y;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_n, [p_n];
    ld.param.f32 %inv, [p_inv];

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    ld.global.u8 %rs_m, [%rd_mp];
    setp.ne.u16 %p_keep, %rs_m, 0;
    shl.b64 %rd_off, %rd_idx, 2;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.f32 %f_x, [%rd_xp];
    mul.rn.f32 %f_s, %f_x, %inv;
    selp.f32 %f_y, %f_s, 0f00000000, %p_keep;
    st.global.f32 [%rd_yp], %f_y;
    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_bwd_f64(
    .param .u64 p_x,
    .param .u64 p_mask,
    .param .u64 p_y,
    .param .u64 p_n,
    .param .f64 p_inv
)
{
    .reg .pred %p_done, %p_keep;
    .reg .u16 %rs_m;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid;
    .reg .u64 %rd_x, %rd_mask, %rd_y, %rd_n, %rd_tid, %rd_idx, %rd_stride;
    .reg .u64 %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f64 %inv, %fd_x, %fd_s, %fd_y;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_n, [p_n];
    ld.param.f64 %inv, [p_inv];

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    ld.global.u8 %rs_m, [%rd_mp];
    setp.ne.u16 %p_keep, %rs_m, 0;
    shl.b64 %rd_off, %rd_idx, 3;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.f64 %fd_x, [%rd_xp];
    mul.rn.f64 %fd_s, %fd_x, %inv;
    selp.f64 %fd_y, %fd_s, 0d0000000000000000, %p_keep;
    st.global.f64 [%rd_yp], %fd_y;
    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_bwd_bf16(
    .param .u64 p_x,
    .param .u64 p_mask,
    .param .u64 p_y,
    .param .u64 p_n,
    .param .f32 p_inv
)
{
    .reg .pred %p_done, %p_keep, %p_nan;
    .reg .u16 %rs_m, %rs_x, %rs_y;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid;
    .reg .u32 %r_u, %r_abs, %r_lsb, %r_bias, %r_rnd, %r_bf;
    .reg .u64 %rd_x, %rd_mask, %rd_y, %rd_n, %rd_tid, %rd_idx, %rd_stride;
    .reg .u64 %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f32 %inv, %f_x, %f_s;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_n, [p_n];
    ld.param.f32 %inv, [p_inv];

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    ld.global.u8 %rs_m, [%rd_mp];
    setp.ne.u16 %p_keep, %rs_m, 0;
    shl.b64 %rd_off, %rd_idx, 1;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.u16 %rs_x, [%rd_xp];
    cvt.u32.u16 %r_u, %rs_x;
    shl.b32 %r_u, %r_u, 16;
    mov.b32 %f_x, %r_u;
    mul.rn.f32 %f_s, %f_x, %inv;
    mov.b32 %r_u, %f_s;
    and.b32 %r_abs, %r_u, 0x7FFFFFFF;
    setp.gt.u32 %p_nan, %r_abs, 0x7F800000;
    shr.u32 %r_lsb, %r_u, 16;
    and.b32 %r_lsb, %r_lsb, 1;
    add.u32 %r_bias, %r_lsb, 0x7FFF;
    add.u32 %r_rnd, %r_u, %r_bias;
    shr.u32 %r_bf, %r_rnd, 16;
    selp.u32 %r_bf, 0x7FC0, %r_bf, %p_nan;
    selp.u32 %r_bf, %r_bf, 0, %p_keep;
    cvt.u16.u32 %rs_y, %r_bf;
    st.global.u16 [%rd_yp], %rs_y;
    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_dropout_bwd_f16(
    .param .u64 p_x,
    .param .u64 p_mask,
    .param .u64 p_y,
    .param .u64 p_n,
    .param .f32 p_inv
)
{
    .reg .pred %p_done, %p_keep;
    .reg .u16 %rs_m;
    .reg .b16 %h_x, %h_s, %h_y;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid;
    .reg .u64 %rd_x, %rd_mask, %rd_y, %rd_n, %rd_tid, %rd_idx, %rd_stride;
    .reg .u64 %rd_mp, %rd_off, %rd_xp, %rd_yp;
    .reg .f32 %inv, %f_x, %f_s;

    ld.param.u64 %rd_x, [p_x];
    ld.param.u64 %rd_mask, [p_mask];
    ld.param.u64 %rd_y, [p_y];
    ld.param.u64 %rd_n, [p_n];
    ld.param.f32 %inv, [p_inv];

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    add.u64 %rd_mp, %rd_mask, %rd_idx;
    ld.global.u8 %rs_m, [%rd_mp];
    setp.ne.u16 %p_keep, %rs_m, 0;
    shl.b64 %rd_off, %rd_idx, 1;
    add.u64 %rd_xp, %rd_x, %rd_off;
    add.u64 %rd_yp, %rd_y, %rd_off;
    ld.global.b16 %h_x, [%rd_xp];
    cvt.f32.f16 %f_x, %h_x;
    mul.rn.f32 %f_s, %f_x, %inv;
    cvt.rn.f16.f32 %h_s, %f_s;
    selp.b16 %h_y, %h_s, 0, %p_keep;
    st.global.b16 [%rd_yp], %h_y;
    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_draw_uniform_f32(
    .param .u64 p_keys,
    .param .u64 p_out,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream
)
{
    .reg .pred %p_done, %p_slow, %p_has_keys;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32;
    .reg .u64 %rd_keys, %rd_out, %rd_n, %rd_row_elems, %rd_stream;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_k, %rd_kp, %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_off, %rd_op;
    .reg .f64 %fd_top, %fd_u;
    .reg .f32 %f_u;

    ld.param.u64 %rd_keys, [p_keys];
    ld.param.u64 %rd_out, [p_out];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    setp.ne.u64 %p_has_keys, %rd_keys, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    mov.u64 %rd_k, %rd_row;
    @!%p_has_keys bra HAVE_K;
    shl.b64 %rd_kp, %rd_row, 3;
    add.u64 %rd_kp, %rd_keys, %rd_kp;
    ld.global.u64 %rd_k, [%rd_kp];
HAVE_K:
    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_k, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;

    shr.u64 %rd_top, %rd_z, 11;
    cvt.rn.f64.u64 %fd_top, %rd_top;
    mul.rn.f64 %fd_u, %fd_top, 0d3CA0000000000000;
    cvt.rn.f32.f64 %f_u, %fd_u;
    shl.b64 %rd_off, %rd_idx, 2;
    add.u64 %rd_op, %rd_out, %rd_off;
    st.global.f32 [%rd_op], %f_u;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_draw_uniform_f64(
    .param .u64 p_keys,
    .param .u64 p_out,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream
)
{
    .reg .pred %p_done, %p_slow, %p_has_keys;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32;
    .reg .u64 %rd_keys, %rd_out, %rd_n, %rd_row_elems, %rd_stream;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_k, %rd_kp, %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_off, %rd_op;
    .reg .f64 %fd_top, %fd_u;

    ld.param.u64 %rd_keys, [p_keys];
    ld.param.u64 %rd_out, [p_out];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    setp.ne.u64 %p_has_keys, %rd_keys, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    mov.u64 %rd_k, %rd_row;
    @!%p_has_keys bra HAVE_K;
    shl.b64 %rd_kp, %rd_row, 3;
    add.u64 %rd_kp, %rd_keys, %rd_kp;
    ld.global.u64 %rd_k, [%rd_kp];
HAVE_K:
    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_k, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;

    shr.u64 %rd_top, %rd_z, 11;
    cvt.rn.f64.u64 %fd_top, %rd_top;
    mul.rn.f64 %fd_u, %fd_top, 0d3CA0000000000000;
    shl.b64 %rd_off, %rd_idx, 3;
    add.u64 %rd_op, %rd_out, %rd_off;
    st.global.f64 [%rd_op], %fd_u;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}

.visible .entry splitmix_draw_normal_u12(
    .param .u64 p_keys,
    .param .u64 p_u1,
    .param .u64 p_u2,
    .param .u64 p_n,
    .param .u64 p_row_elems,
    .param .u32 p_mmul,
    .param .u32 p_mshift,
    .param .u64 p_stream
)
{
    .reg .pred %p_done, %p_slow, %p_has_keys;
    .reg .u32 %r_tid, %r_ntid, %r_ctaid, %r_nctaid, %r_mmul, %r_mshift, %r_idx32;
    .reg .u64 %rd_keys, %rd_u1, %rd_u2, %rd_n, %rd_row_elems, %rd_stream;
    .reg .u64 %rd_tid, %rd_idx, %rd_stride, %rd_prod, %rd_row, %rd_rm, %rd_col;
    .reg .u64 %rd_k, %rd_kp, %rd_p, %rd_t1, %rd_t2, %rd_z, %rd_s, %rd_top, %rd_top1p, %rd_top2;
    .reg .u64 %rd_off, %rd_o1, %rd_o2;
    .reg .f64 %fd_1, %fd_2, %fd_u1, %fd_u2;

    ld.param.u64 %rd_keys, [p_keys];
    ld.param.u64 %rd_u1, [p_u1];
    ld.param.u64 %rd_u2, [p_u2];
    ld.param.u64 %rd_n, [p_n];
    ld.param.u64 %rd_row_elems, [p_row_elems];
    ld.param.u32 %r_mmul, [p_mmul];
    ld.param.u32 %r_mshift, [p_mshift];
    ld.param.u64 %rd_stream, [p_stream];
    setp.ne.u64 %p_has_keys, %rd_keys, 0;

    mov.u32 %r_tid, %tid.x;
    mov.u32 %r_ntid, %ntid.x;
    mov.u32 %r_ctaid, %ctaid.x;
    mov.u32 %r_nctaid, %nctaid.x;
    cvt.u64.u32 %rd_tid, %r_tid;
    mad.wide.u32 %rd_idx, %r_ctaid, %r_ntid, %rd_tid;
    mul.wide.u32 %rd_stride, %r_nctaid, %r_ntid;

LOOP:
    setp.ge.u64 %p_done, %rd_idx, %rd_n;
    @%p_done bra DONE;
    setp.eq.u32 %p_slow, %r_mmul, 0;
    @%p_slow bra SLOW_DIV;
    cvt.u32.u64 %r_idx32, %rd_idx;
    mul.wide.u32 %rd_prod, %r_idx32, %r_mmul;
    shr.u64 %rd_row, %rd_prod, %r_mshift;
    bra HAVE_ROW;
SLOW_DIV:
    div.u64 %rd_row, %rd_idx, %rd_row_elems;
HAVE_ROW:
    mul.lo.u64 %rd_rm, %rd_row, %rd_row_elems;
    sub.u64 %rd_col, %rd_idx, %rd_rm;

    mov.u64 %rd_k, %rd_row;
    @!%p_has_keys bra HAVE_K;
    shl.b64 %rd_kp, %rd_row, 3;
    add.u64 %rd_kp, %rd_keys, %rd_kp;
    ld.global.u64 %rd_k, [%rd_kp];
HAVE_K:
    add.u64 %rd_p, %rd_col, 1;
    mul.lo.u64 %rd_t1, %rd_p, 0x94D049BB133111EB;
    add.u64 %rd_t2, %rd_t1, %rd_stream;
    mad.lo.u64 %rd_z, %rd_k, 0xBF58476D1CE4E5B9, %rd_t2;
    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;

    shr.u64 %rd_top, %rd_z, 11;
    add.u64 %rd_top1p, %rd_top, 1;
    cvt.rn.f64.u64 %fd_1, %rd_top1p;
    mul.rn.f64 %fd_u1, %fd_1, 0d3CA0000000000000;

    shr.u64 %rd_s, %rd_z, 30;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0xBF58476D1CE4E5B9;
    shr.u64 %rd_s, %rd_z, 27;
    xor.b64 %rd_z, %rd_z, %rd_s;
    mul.lo.u64 %rd_z, %rd_z, 0x94D049BB133111EB;
    shr.u64 %rd_s, %rd_z, 31;
    xor.b64 %rd_z, %rd_z, %rd_s;

    shr.u64 %rd_top2, %rd_z, 11;
    cvt.rn.f64.u64 %fd_2, %rd_top2;
    mul.rn.f64 %fd_u2, %fd_2, 0d3CA0000000000000;

    shl.b64 %rd_off, %rd_idx, 3;
    add.u64 %rd_o1, %rd_u1, %rd_off;
    add.u64 %rd_o2, %rd_u2, %rd_off;
    st.global.f64 [%rd_o1], %fd_u1;
    st.global.f64 [%rd_o2], %fd_u2;

    add.u64 %rd_idx, %rd_idx, %rd_stride;
    bra LOOP;
DONE:
    ret;
}
)PTX";
// clang-format on

struct CudaKernels {
    CUmodule mod = nullptr;
    CUfunction fwd_f32 = nullptr;
    CUfunction fwd_f64 = nullptr;
    CUfunction fwd_bf16 = nullptr;
    CUfunction fwd_f16 = nullptr;
    CUfunction bwd_f32 = nullptr;
    CUfunction bwd_f64 = nullptr;
    CUfunction bwd_bf16 = nullptr;
    CUfunction bwd_f16 = nullptr;
    CUfunction draw_u_f32 = nullptr;
    CUfunction draw_u_f64 = nullptr;
    CUfunction draw_n_u12 = nullptr;
    bool ok = false;
};

std::mutex g_kernels_mutex;
std::unordered_map<CUcontext, CudaKernels> g_kernels_by_ctx;

const CudaKernels *kernels_for_current_context()
{
    const CudaDriver &d = driver();
    if (!d.ready) return nullptr;
    CUcontext ctx = nullptr;
    if (d.cuCtxGetCurrent(&ctx) != CUDA_SUCCESS_CODE || ctx == nullptr) return nullptr;

    std::lock_guard<std::mutex> lock(g_kernels_mutex);
    auto it = g_kernels_by_ctx.find(ctx);
    if (it != g_kernels_by_ctx.end()) return it->second.ok ? &it->second : nullptr;

    CudaKernels k;
    if (d.cuModuleLoadData(&k.mod, kSplitMixPtx) == CUDA_SUCCESS_CODE && k.mod != nullptr) {
        auto get = [&](CUfunction &fn, const char *name) {
            return d.cuModuleGetFunction(&fn, k.mod, name) == CUDA_SUCCESS_CODE && fn != nullptr;
        };
        k.ok = get(k.fwd_f32, "splitmix_dropout_fwd_f32") &&
               get(k.fwd_f64, "splitmix_dropout_fwd_f64") &&
               get(k.fwd_bf16, "splitmix_dropout_fwd_bf16") &&
               get(k.fwd_f16, "splitmix_dropout_fwd_f16") &&
               get(k.bwd_f32, "splitmix_dropout_bwd_f32") &&
               get(k.bwd_f64, "splitmix_dropout_bwd_f64") &&
               get(k.bwd_bf16, "splitmix_dropout_bwd_bf16") &&
               get(k.bwd_f16, "splitmix_dropout_bwd_f16") &&
               get(k.draw_u_f32, "splitmix_draw_uniform_f32") &&
               get(k.draw_u_f64, "splitmix_draw_uniform_f64") &&
               get(k.draw_n_u12, "splitmix_draw_normal_u12");
        if (!k.ok) {
            if (d.cuModuleUnload) d.cuModuleUnload(k.mod);
            k.mod = nullptr;
        }
    }
    auto [ins, _] = g_kernels_by_ctx.emplace(ctx, k);
    return ins->second.ok ? &ins->second : nullptr;
}

/* Precompute fast-division constants exact for 0 <= idx < 2^31 and 1 <= d < 2^31:
 *   q = ((uint64_t)idx * mmul) >> mshift.
 * Sets mmul = 0 for larger tensors so the kernel falls back to div.u64. */
void make_magic(int64_t n, int64_t row_elems, uint32_t &mmul, uint32_t &mshift)
{
    if (n <= 0 || row_elems <= 0 || n > 0x7FFFFFFFLL || row_elems > 0x7FFFFFFFLL) {
        mmul = 0;
        mshift = 0;
        return;
    }
    uint32_t d = static_cast<uint32_t>(row_elems);
    if (d == 1u) {
        mmul = 0x80000000u;
        mshift = 31u;
        return;
    }
    uint32_t sh = 0u;
    uint32_t t = d - 1u;
    while (t > 0u) {
        t >>= 1u;
        sh++;
    }
    uint64_t num = (1ULL << (31u + sh)) + static_cast<uint64_t>(d - 1u);
    mmul = static_cast<uint32_t>(num / static_cast<uint64_t>(d));
    mshift = 31u + sh;
}

constexpr uint32_t kBlockSize = 256u;

uint32_t grid_size(int64_t n)
{
    uint64_t blocks = (static_cast<uint64_t>(n) + kBlockSize - 1ULL) / kBlockSize;
    return static_cast<uint32_t>(std::min<uint64_t>(blocks, 65535ULL));
}

} // namespace

bool cuda_splitmix_available(torch::Device device)
{
    if (!device.is_cuda() || !driver().ready) return false;
    c10::DeviceGuard guard(device);
    return kernels_for_current_context() != nullptr;
}

bool cuda_splitmix_dropout_fwd(const torch::Tensor &x, torch::Tensor &y, torch::Tensor &mask_out,
                               bool save_mask, int64_t row_elems, uint64_t stream,
                               uint64_t threshold, double inv_keep)
{
    if (!x.is_cuda() || !y.is_cuda() || x.device() != y.device() || !x.is_contiguous() ||
        !y.is_contiguous())
        return false;
    if (x.scalar_type() != y.scalar_type() || x.numel() != y.numel()) return false;
    if (save_mask && (!mask_out.defined() || !mask_out.is_cuda() ||
                      mask_out.device() != x.device() || !mask_out.is_contiguous() ||
                      mask_out.scalar_type() != torch::kUInt8 || mask_out.numel() != x.numel())) {
        return false;
    }
    int64_t n = x.numel();
    if (n == 0) return true;
    if (row_elems <= 0 || n % row_elems != 0) return false;

    c10::DeviceGuard guard(x.device());
    const CudaKernels *k = kernels_for_current_context();
    if (!k) return false;

    CUfunction fn = nullptr;
    bool use_f64 = false;
    switch (x.scalar_type()) {
    case torch::kFloat32:
        fn = k->fwd_f32;
        break;
    case torch::kFloat64:
        fn = k->fwd_f64;
        use_f64 = true;
        break;
    case torch::kBFloat16:
        fn = k->fwd_bf16;
        break;
    case torch::kHalf:
        fn = k->fwd_f16;
        break;
    default:
        return false;
    }

    uint64_t x_ptr = reinterpret_cast<uint64_t>(x.data_ptr());
    uint64_t y_ptr = reinterpret_cast<uint64_t>(y.data_ptr());
    uint64_t mask_ptr = save_mask ? reinterpret_cast<uint64_t>(mask_out.data_ptr()) : 0ULL;
    uint64_t n_u64 = static_cast<uint64_t>(n);
    uint64_t re_u64 = static_cast<uint64_t>(row_elems);
    uint32_t mmul = 0u, mshift = 0u;
    make_magic(n, row_elems, mmul, mshift);
    float inv_f = static_cast<float>(inv_keep);
    double inv_d = inv_keep;
    uint32_t wmask = save_mask ? 1u : 0u;

    void *params[] = {
        &x_ptr,     &y_ptr,
        &mask_ptr,  &n_u64,
        &re_u64,    &mmul,
        &mshift,    &stream,
        &threshold, use_f64 ? static_cast<void *>(&inv_d) : static_cast<void *>(&inv_f),
        &wmask,
    };
    CUstream cu_stream = at::accelerator::getCurrentStream(x.device().index()).native_handle();
    CUresult rc = driver().cuLaunchKernel(fn, grid_size(n), 1u, 1u, kBlockSize, 1u, 1u, 0u,
                                          cu_stream, params, nullptr);
    return rc == CUDA_SUCCESS_CODE;
}

bool cuda_splitmix_dropout_bwd(const torch::Tensor &grad_out, const torch::Tensor &mask,
                               torch::Tensor &grad_in, double inv_keep)
{
    if (!grad_out.is_cuda() || !mask.is_cuda() || !grad_in.is_cuda() ||
        mask.device() != grad_out.device() || grad_in.device() != grad_out.device())
        return false;
    if (!grad_out.is_contiguous() || !mask.is_contiguous() || !grad_in.is_contiguous())
        return false;
    if (grad_out.scalar_type() != grad_in.scalar_type() || mask.scalar_type() != torch::kUInt8)
        return false;
    int64_t n = grad_out.numel();
    if (mask.numel() != n || grad_in.numel() != n) return false;
    if (n == 0) return true;

    c10::DeviceGuard guard(grad_out.device());
    const CudaKernels *k = kernels_for_current_context();
    if (!k) return false;

    CUfunction fn = nullptr;
    bool use_f64 = false;
    switch (grad_out.scalar_type()) {
    case torch::kFloat32:
        fn = k->bwd_f32;
        break;
    case torch::kFloat64:
        fn = k->bwd_f64;
        use_f64 = true;
        break;
    case torch::kBFloat16:
        fn = k->bwd_bf16;
        break;
    case torch::kHalf:
        fn = k->bwd_f16;
        break;
    default:
        return false;
    }

    uint64_t g_ptr = reinterpret_cast<uint64_t>(grad_out.data_ptr());
    uint64_t m_ptr = reinterpret_cast<uint64_t>(mask.data_ptr());
    uint64_t out_ptr = reinterpret_cast<uint64_t>(grad_in.data_ptr());
    uint64_t n_u64 = static_cast<uint64_t>(n);
    float inv_f = static_cast<float>(inv_keep);
    double inv_d = inv_keep;

    void *params[] = {
        &g_ptr,
        &m_ptr,
        &out_ptr,
        &n_u64,
        use_f64 ? static_cast<void *>(&inv_d) : static_cast<void *>(&inv_f),
    };
    CUstream cu_stream =
        at::accelerator::getCurrentStream(grad_out.device().index()).native_handle();
    CUresult rc = driver().cuLaunchKernel(fn, grid_size(n), 1u, 1u, kBlockSize, 1u, 1u, 0u,
                                          cu_stream, params, nullptr);
    return rc == CUDA_SUCCESS_CODE;
}

bool cuda_splitmix_draw_uniform(const torch::Tensor &keys, torch::Tensor &out, int64_t row_elems,
                                uint64_t stream)
{
    if (!out.is_cuda() || !out.is_contiguous()) return false;
    if (keys.defined() && (!keys.is_cuda() || keys.device() != out.device() ||
                           !keys.is_contiguous() || keys.scalar_type() != torch::kInt64)) {
        return false;
    }
    int64_t n = out.numel();
    if (n == 0) return true;
    if (row_elems <= 0 || n % row_elems != 0) return false;
    if (keys.defined() && keys.numel() < n / row_elems) return false;

    c10::DeviceGuard guard(out.device());
    const CudaKernels *k = kernels_for_current_context();
    if (!k) return false;

    CUfunction fn = nullptr;
    if (out.scalar_type() == torch::kFloat32)
        fn = k->draw_u_f32;
    else if (out.scalar_type() == torch::kFloat64)
        fn = k->draw_u_f64;
    else
        return false;

    uint64_t keys_ptr = keys.defined() ? reinterpret_cast<uint64_t>(keys.data_ptr()) : 0ULL;
    uint64_t out_ptr = reinterpret_cast<uint64_t>(out.data_ptr());
    uint64_t n_u64 = static_cast<uint64_t>(n);
    uint64_t re_u64 = static_cast<uint64_t>(row_elems);
    uint32_t mmul = 0u, mshift = 0u;
    make_magic(n, row_elems, mmul, mshift);

    void *params[] = {&keys_ptr, &out_ptr, &n_u64, &re_u64, &mmul, &mshift, &stream};
    CUstream cu_stream = at::accelerator::getCurrentStream(out.device().index()).native_handle();
    CUresult rc = driver().cuLaunchKernel(fn, grid_size(n), 1u, 1u, kBlockSize, 1u, 1u, 0u,
                                          cu_stream, params, nullptr);
    return rc == CUDA_SUCCESS_CODE;
}

bool cuda_splitmix_draw_normal_u12(const torch::Tensor &keys, torch::Tensor &u1, torch::Tensor &u2,
                                   int64_t row_elems, uint64_t stream)
{
    if (!u1.is_cuda() || !u2.is_cuda() || u2.device() != u1.device() || !u1.is_contiguous() ||
        !u2.is_contiguous())
        return false;
    if (u1.scalar_type() != torch::kFloat64 || u2.scalar_type() != torch::kFloat64) return false;
    if (u1.numel() != u2.numel()) return false;
    if (keys.defined() && (!keys.is_cuda() || keys.device() != u1.device() ||
                           !keys.is_contiguous() || keys.scalar_type() != torch::kInt64)) {
        return false;
    }
    int64_t n = u1.numel();
    if (n == 0) return true;
    if (row_elems <= 0 || n % row_elems != 0) return false;
    if (keys.defined() && keys.numel() < n / row_elems) return false;

    c10::DeviceGuard guard(u1.device());
    const CudaKernels *k = kernels_for_current_context();
    if (!k) return false;

    uint64_t keys_ptr = keys.defined() ? reinterpret_cast<uint64_t>(keys.data_ptr()) : 0ULL;
    uint64_t u1_ptr = reinterpret_cast<uint64_t>(u1.data_ptr());
    uint64_t u2_ptr = reinterpret_cast<uint64_t>(u2.data_ptr());
    uint64_t n_u64 = static_cast<uint64_t>(n);
    uint64_t re_u64 = static_cast<uint64_t>(row_elems);
    uint32_t mmul = 0u, mshift = 0u;
    make_magic(n, row_elems, mmul, mshift);

    void *params[] = {&keys_ptr, &u1_ptr, &u2_ptr, &n_u64, &re_u64, &mmul, &mshift, &stream};
    CUstream cu_stream = at::accelerator::getCurrentStream(u1.device().index()).native_handle();
    CUresult rc = driver().cuLaunchKernel(k->draw_n_u12, grid_size(n), 1u, 1u, kBlockSize, 1u, 1u,
                                          0u, cu_stream, params, nullptr);
    return rc == CUDA_SUCCESS_CODE;
}

#else

bool cuda_splitmix_available(torch::Device)
{
    return false;
}

bool cuda_splitmix_dropout_fwd(const torch::Tensor &, torch::Tensor &, torch::Tensor &, bool,
                               int64_t, uint64_t, uint64_t, double)
{
    return false;
}

bool cuda_splitmix_dropout_bwd(const torch::Tensor &, const torch::Tensor &, torch::Tensor &,
                               double)
{
    return false;
}

bool cuda_splitmix_draw_uniform(const torch::Tensor &, torch::Tensor &, int64_t, uint64_t)
{
    return false;
}

bool cuda_splitmix_draw_normal_u12(const torch::Tensor &, torch::Tensor &, torch::Tensor &, int64_t,
                                   uint64_t)
{
    return false;
}

#endif

} // namespace east_ds::nn
