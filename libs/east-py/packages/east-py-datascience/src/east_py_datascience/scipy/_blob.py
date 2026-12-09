#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Portable SciPy model blobs (``E3INT001``, ``E3KDE001``) shared by east-py and east-c."""

from __future__ import annotations

import math

import numpy as np
from east.types.values import EastBlob

from east_py_datascience._blob_codec import BlobReader, BlobWriter

INTERP_MAGIC = b"E3INT001"
KDE_MAGIC = b"E3KDE001"

INTERP_KINDS = {"linear": 0, "quadratic": 1, "cubic": 2}
ID_TO_INTERP_KIND = {v: k for k, v in INTERP_KINDS.items()}


def encode_interp_1d(x: np.ndarray, y: np.ndarray, kind: str) -> EastBlob:
    """Fit and encode a 1-D interpolator (linear, quadratic, or cubic B-spline) to ``E3INT001``."""
    if kind not in INTERP_KINDS:
        raise RuntimeError(f"scipy_interpolate_1d_fit: unknown kind '{kind}'")

    x_arr = np.asarray(x, dtype=np.float64).ravel()
    y_arr = np.asarray(y, dtype=np.float64).ravel()
    order = np.argsort(x_arr, kind="mergesort")
    x_sorted = x_arr[order]
    y_sorted = y_arr[order]

    t_arr = np.empty(0, dtype=np.float64)
    c_arr = np.empty(0, dtype=np.float64)
    if kind in ("quadratic", "cubic"):
        from scipy.interpolate import make_interp_spline

        k = 2 if kind == "quadratic" else 3
        spl = make_interp_spline(x_sorted, y_sorted, k=k)
        t_arr = np.asarray(spl.t, dtype=np.float64)
        c_arr = np.asarray(spl.c, dtype=np.float64)

    w = BlobWriter(INTERP_MAGIC)
    w.u8(INTERP_KINDS[kind])
    w.f64_vec(x_sorted)
    w.f64_vec(y_sorted)
    w.f64_vec(t_arr)
    w.f64_vec(c_arr)
    return w.to_blob()


def evaluate_interp_1d(blob: EastBlob | bytes, x_query: np.ndarray, fn: str) -> np.ndarray:
    """Evaluate a portable ``E3INT001`` interpolator at ``x_query`` (extrapolating beyond endpoints)."""
    r = BlobReader(blob, INTERP_MAGIC, fn)
    kind_id = r.u8()
    x_knots = r.f64_vec()
    y_knots = r.f64_vec()
    t_arr = r.f64_vec()
    c_arr = r.f64_vec()
    r.finish()

    if kind_id not in ID_TO_INTERP_KIND:
        raise RuntimeError(f"{fn}: unknown interpolation kind id {kind_id}")
    kind = ID_TO_INTERP_KIND[kind_id]
    if kind == "linear" and (x_knots.size == 0 or y_knots.size != x_knots.size):
        raise r.corrupt(f"{x_knots.size} knots and {y_knots.size} values, not one value per knot")
    k = 2 if kind == "quadratic" else 3
    if kind != "linear" and (c_arr.size < k + 1 or t_arr.size != c_arr.size + k + 1):
        raise r.corrupt(f"{t_arr.size} knots and {c_arr.size} coefficients, which are no spline of degree {k}")
    xq = np.asarray(x_query, dtype=np.float64).ravel()
    if xq.size == 0:
        return np.empty(0, dtype=np.float64)

    if kind == "linear":
        n = x_knots.size
        idx = np.searchsorted(x_knots, xq, side="right") - 1
        idx = np.clip(idx, 0, n - 2)
        x0 = x_knots[idx]
        x1 = x_knots[idx + 1]
        y0 = y_knots[idx]
        y1 = y_knots[idx + 1]
        return y0 + (xq - x0) * (y1 - y0) / (x1 - x0)

    from scipy.interpolate import BSpline

    k = 2 if kind == "quadratic" else 3
    spl = BSpline(t_arr, c_arr, k, extrapolate=True)
    return np.asarray(spl(xq), dtype=np.float64).ravel()


def encode_kde(kde: object) -> EastBlob:
    """Encode a fitted 1-D ``scipy.stats.gaussian_kde`` to ``E3KDE001``."""
    dataset = np.asarray(kde.dataset, dtype=np.float64).ravel()  # type: ignore[attr-defined]
    weights = np.asarray(kde.weights, dtype=np.float64).ravel()  # type: ignore[attr-defined]
    bandwidth = float(kde.factor)  # type: ignore[attr-defined]
    inv_cov = float(np.asarray(kde.inv_cov, dtype=np.float64).ravel()[0])  # type: ignore[attr-defined]
    cov = float(np.asarray(kde.covariance, dtype=np.float64).ravel()[0])  # type: ignore[attr-defined]
    norm_factor = math.sqrt(2.0 * math.pi * cov)

    w = BlobWriter(KDE_MAGIC)
    w.f64(bandwidth)
    w.f64(inv_cov)
    w.f64(norm_factor)
    w.f64_vec(dataset)
    w.f64_vec(weights)
    return w.to_blob()


def evaluate_kde(blob: EastBlob | bytes, points: np.ndarray, fn: str) -> np.ndarray:
    """Evaluate a portable ``E3KDE001`` Gaussian KDE at 1-D ``points``."""
    r = BlobReader(blob, KDE_MAGIC, fn)
    _bandwidth = r.f64()
    inv_cov = r.f64()
    norm_factor = r.f64()
    dataset = r.f64_vec()
    weights = r.f64_array((dataset.size,), "the weights")
    r.finish()

    pts = np.asarray(points, dtype=np.float64).ravel()
    if pts.size == 0:
        return np.empty(0, dtype=np.float64)
    diff = pts[:, np.newaxis] - dataset[np.newaxis, :]
    dens = np.exp(-0.5 * diff * diff * inv_cov) @ weights / norm_factor
    return np.asarray(dens, dtype=np.float64).ravel()


__all__ = [
    "INTERP_MAGIC",
    "KDE_MAGIC",
    "encode_interp_1d",
    "evaluate_interp_1d",
    "encode_kde",
    "evaluate_kde",
]
