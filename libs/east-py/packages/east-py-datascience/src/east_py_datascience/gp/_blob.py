#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Portable Gaussian Process model blob (``E3GPR001``) shared by east-py and east-c."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import numpy as np
from east.types.values import EastBlob

from east_py_datascience._blob_codec import BlobReader, BlobWriter

GP_MAGIC = b"E3GPR001"

KERNEL_IDS: dict[str, int] = {
    "rbf": 0,
    "matern_1_2": 1,
    "matern_3_2": 2,
    "matern_5_2": 3,
    "rational_quadratic": 4,
    "dot_product": 5,
}
ID_TO_KERNEL: dict[int, str] = {v: k for k, v in KERNEL_IDS.items()}


@dataclass
class PortableGP:
    """Portable fitted GP regressor parameters and Cholesky factors."""

    kernel_type: str
    n_samples: int
    n_features: int
    constant_value: float
    param1: float  # length_scale (rbf/matern/rq) or sigma_0 (dot_product)
    param2: float  # alpha (rq) or 0.0
    alpha_noise: float
    y_mean: float
    y_std: float
    X_train: np.ndarray  # (n_samples, n_features)
    L: np.ndarray  # (n_samples, n_samples) lower triangular
    alpha_vec: np.ndarray  # (n_samples,)


def encode_sklearn_gp(gp: Any, kernel_type: str, alpha_noise: float) -> EastBlob:
    """Serialize a fitted sklearn ``GaussianProcessRegressor`` to ``E3GPR001``."""
    if kernel_type not in KERNEL_IDS:
        raise RuntimeError(f"gp_train: unknown kernel type '{kernel_type}'")

    k = gp.kernel_
    constant_value = float(k.k1.constant_value)
    k2 = k.k2
    if kernel_type == "dot_product":
        param1 = float(k2.sigma_0)
        param2 = 0.0
    elif kernel_type == "rational_quadratic":
        param1 = float(k2.length_scale)
        param2 = float(k2.alpha)
    else:
        param1 = float(k2.length_scale)
        param2 = 0.0

    X_train = np.asarray(gp.X_train_, dtype=np.float64)
    L = np.asarray(gp.L_, dtype=np.float64)
    alpha_vec = np.asarray(gp.alpha_, dtype=np.float64).ravel()
    y_mean = float(np.asarray(gp._y_train_mean).ravel()[0])
    y_std = float(np.asarray(gp._y_train_std).ravel()[0])

    w = BlobWriter(GP_MAGIC)
    w.u8(KERNEL_IDS[kernel_type])
    w.u64(X_train.shape[0])
    w.u64(X_train.shape[1])
    w.f64(constant_value)
    w.f64(param1)
    w.f64(param2)
    w.f64(float(alpha_noise))
    w.f64(y_mean)
    w.f64(y_std)
    w.f64_vec(X_train)
    w.f64_vec(L)
    w.f64_vec(alpha_vec)
    return w.to_blob()


def decode_gp(blob: EastBlob | bytes, fn: str) -> PortableGP:
    """Deserialize an ``E3GPR001`` GP blob."""
    r = BlobReader(blob, GP_MAGIC, fn)
    kid = r.u8()
    if kid not in ID_TO_KERNEL:
        raise RuntimeError(f"{fn}: unknown GP kernel id {kid}")
    n_samples = r.u64()
    n_features = r.u64()
    if n_samples == 0 or n_features == 0:
        raise RuntimeError(f"{fn}: corrupted GP blob: dimensions must be positive")
    constant_value = r.f64()
    param1 = r.f64()
    param2 = r.f64()
    alpha_noise = r.f64()
    y_mean = r.f64()
    y_std = r.f64()
    X_train = r.f64_array((n_samples, n_features), "the training inputs")
    L = r.f64_array((n_samples, n_samples), "the Cholesky factor")
    alpha_vec = r.f64_array((n_samples,), "the dual coefficients")
    r.finish()
    if alpha_vec.size != n_samples:
        raise RuntimeError(f"{fn}: corrupted GP blob: alpha length {alpha_vec.size} != {n_samples}")
    return PortableGP(
        kernel_type=ID_TO_KERNEL[kid],
        n_samples=n_samples,
        n_features=n_features,
        constant_value=constant_value,
        param1=param1,
        param2=param2,
        alpha_noise=alpha_noise,
        y_mean=y_mean,
        y_std=y_std,
        X_train=X_train,
        L=L,
        alpha_vec=alpha_vec,
    )


def _kernel_cross(gp: PortableGP, X: np.ndarray) -> np.ndarray:
    """Evaluate ``K(X, X_train)`` of shape ``(m, n)``."""
    c = gp.constant_value
    ktype = gp.kernel_type
    if ktype == "dot_product":
        return c * (gp.param1 * gp.param1 + X @ gp.X_train.T)

    # Pairwise squared Euclidean distances (m, n)
    diff = X[:, np.newaxis, :] - gp.X_train[np.newaxis, :, :]
    sq_dist = np.sum(diff * diff, axis=2)
    ls = gp.param1
    if ktype == "rbf":
        return c * np.exp(-0.5 * sq_dist / (ls * ls))
    dist = np.sqrt(np.maximum(sq_dist, 0.0))
    if ktype == "matern_1_2":
        return c * np.exp(-dist / ls)
    if ktype == "matern_3_2":
        z = math.sqrt(3.0) * dist / ls
        return c * (1.0 + z) * np.exp(-z)
    if ktype == "matern_5_2":
        z = math.sqrt(5.0) * dist / ls
        return c * (1.0 + z + (z * z) / 3.0) * np.exp(-z)
    if ktype == "rational_quadratic":
        a = gp.param2
        return c * np.power(1.0 + sq_dist / (2.0 * a * ls * ls), -a)
    raise RuntimeError(f"unknown GP kernel '{ktype}'")


def _kernel_diag(gp: PortableGP, X: np.ndarray) -> np.ndarray:
    """Evaluate diagonal ``k(x_i, x_i)`` of shape ``(m,)``."""
    if gp.kernel_type == "dot_product":
        return gp.constant_value * (gp.param1 * gp.param1 + np.sum(X * X, axis=1))
    return np.full(X.shape[0], gp.constant_value, dtype=np.float64)


def predict_gp(gp: PortableGP, X: np.ndarray, return_std: bool = False) -> tuple[np.ndarray, np.ndarray | None]:
    """Predict posterior mean (and optional std) from a decoded :class:`PortableGP`."""
    if X.shape[1] != gp.n_features:
        raise ValueError(f"X has {X.shape[1]} features, expected {gp.n_features}")
    if X.shape[0] == 0:
        empty = np.empty(0, dtype=np.float64)
        return (empty, empty) if return_std else (empty, None)

    K_trans = _kernel_cross(gp, X)
    y_mean_pred = (K_trans @ gp.alpha_vec) * gp.y_std + gp.y_mean
    if not return_std:
        return y_mean_pred, None

    from scipy.linalg import solve_triangular

    V = solve_triangular(gp.L, K_trans.T, lower=True, check_finite=False)
    y_var = _kernel_diag(gp, X) - np.einsum("ij,ij->j", V, V)
    y_var = np.maximum(y_var, 0.0) * (gp.y_std * gp.y_std)
    return y_mean_pred, np.sqrt(y_var)


__all__ = [
    "GP_MAGIC",
    "KERNEL_IDS",
    "PortableGP",
    "encode_sklearn_gp",
    "decode_gp",
    "predict_gp",
]
