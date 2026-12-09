#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Portable scikit-learn model blobs shared by east-py and east-c.

Formats:
  - ``E3SCL001``: StandardScaler, MinMaxScaler, RobustScaler
  - ``E3ENC001``: LabelEncoder, OrdinalEncoder
  - ``E3GMM001``: GaussianMixture (full, tied, diag, spherical)
  - ``E3CHN001``: RegressorChain over XGBoost / LightGBM / GP portable blobs
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

import numpy as np
from east.types.values import EastBlob

from east_py_datascience._blob_codec import BlobReader, BlobWriter
from east_py_datascience.gp._blob import decode_gp, encode_sklearn_gp, predict_gp
from east_py_datascience.lightgbm._blob import encode_regressor as lgb_encode_reg
from east_py_datascience.lightgbm._blob import load_regressor as lgb_load_reg
from east_py_datascience.xgboost._blob import booster_blob as xgb_encode_reg
from east_py_datascience.xgboost._blob import load_regressor as xgb_load_reg

SCALER_MAGIC = b"E3SCL001"
ENCODER_MAGIC = b"E3ENC001"
GMM_MAGIC = b"E3GMM001"
CHAIN_MAGIC = b"E3CHN001"

SCALER_STANDARD = 0
SCALER_MINMAX = 1
SCALER_ROBUST = 2

ENCODER_LABEL = 0
ENCODER_ORDINAL = 1

COV_TYPES = {"full": 0, "tied": 1, "diag": 2, "spherical": 3}
ID_TO_COV_TYPE = {v: k for k, v in COV_TYPES.items()}

CHAIN_BASE_TYPES = {"xgboost": 0, "lightgbm": 1, "gp": 2}
ID_TO_CHAIN_BASE = {v: k for k, v in CHAIN_BASE_TYPES.items()}


# ============================================================================
# Scalers (E3SCL001)
# ============================================================================


def encode_scaler(kind: int, offset: np.ndarray, scale: np.ndarray) -> EastBlob:
    w = BlobWriter(SCALER_MAGIC)
    w.u8(kind)
    w.f64_vec(np.asarray(offset, dtype=np.float64))
    w.f64_vec(np.asarray(scale, dtype=np.float64))
    return w.to_blob()


def transform_scaler(blob: EastBlob | bytes, expected_kind: int, X: np.ndarray, fn: str) -> np.ndarray:
    r = BlobReader(blob, SCALER_MAGIC, fn)
    kind = r.u8()
    offset = r.f64_vec()
    scale = r.f64_array((offset.size,), "the scale")
    r.finish()
    if kind != expected_kind:
        raise RuntimeError(f"{fn}: scaler blob kind mismatch")
    if scale.size != offset.size:
        raise RuntimeError(f"{fn}: corrupted scaler blob (scale/offset length mismatch)")
    if X.shape[1] != offset.size:
        raise RuntimeError(f"{fn}: X has {X.shape[1]} features, expected {offset.size}")
    return (X - offset[np.newaxis, :]) / scale[np.newaxis, :]


# ============================================================================
# Encoders (E3ENC001)
# ============================================================================


def encode_label_encoder(classes: np.ndarray) -> EastBlob:
    w = BlobWriter(ENCODER_MAGIC)
    w.u8(ENCODER_LABEL)
    w.i64_vec(np.asarray(classes, dtype=np.int64))
    return w.to_blob()


def decode_label_encoder(blob: EastBlob | bytes, fn: str) -> np.ndarray:
    r = BlobReader(blob, ENCODER_MAGIC, fn)
    kind = r.u8()
    if kind != ENCODER_LABEL:
        raise RuntimeError(f"{fn}: expected label_encoder blob")
    classes = r.i64_vec()
    r.finish()
    return classes


def encode_ordinal_encoder(categories: list[np.ndarray]) -> EastBlob:
    w = BlobWriter(ENCODER_MAGIC)
    w.u8(ENCODER_ORDINAL)
    w.u64(len(categories))
    for col_cats in categories:
        w.f64_vec(np.asarray(col_cats, dtype=np.float64))
    return w.to_blob()


def decode_ordinal_encoder(blob: EastBlob | bytes, fn: str) -> list[np.ndarray]:
    r = BlobReader(blob, ENCODER_MAGIC, fn)
    kind = r.u8()
    if kind != ENCODER_ORDINAL:
        raise RuntimeError(f"{fn}: expected ordinal_encoder blob")
    n_features = r.u64()
    cats = [r.f64_vec() for _ in range(n_features)]
    r.finish()
    return cats


# ============================================================================
# GaussianMixture (E3GMM001)
# ============================================================================


@dataclass
class PortableGMM:
    cov_type: str
    n_components: int
    n_features: int
    converged: bool
    n_iter: int
    lower_bound: float
    weights: np.ndarray  # (K,)
    means: np.ndarray  # (K, D)
    covariances: np.ndarray
    precisions_cholesky: np.ndarray


def encode_sklearn_gmm(gmm: Any) -> EastBlob:
    cov_type = str(gmm.covariance_type)
    k = int(gmm.n_components)
    d = int(gmm.means_.shape[1])
    w = BlobWriter(GMM_MAGIC)
    w.u8(COV_TYPES[cov_type])
    w.u64(k)
    w.u64(d)
    w.u8(1 if bool(gmm.converged_) else 0)
    w.u64(int(gmm.n_iter_))
    w.f64(float(gmm.lower_bound_))
    w.f64_vec(np.asarray(gmm.weights_, dtype=np.float64))
    w.f64_vec(np.asarray(gmm.means_, dtype=np.float64))
    w.f64_vec(np.asarray(gmm.covariances_, dtype=np.float64))
    w.f64_vec(np.asarray(gmm.precisions_cholesky_, dtype=np.float64))
    return w.to_blob()


def decode_gmm(blob: EastBlob | bytes, fn: str) -> PortableGMM:
    r = BlobReader(blob, GMM_MAGIC, fn)
    cid = r.u8()
    if cid not in ID_TO_COV_TYPE:
        raise RuntimeError(f"{fn}: unknown GMM covariance type id {cid}")
    cov_type = ID_TO_COV_TYPE[cid]
    k = r.u64()
    d = r.u64()
    converged = r.u8() != 0
    n_iter = r.u64()
    lower_bound = r.f64()
    # The component count is held to the weights the blob holds, one per
    # component, before any array is shaped by it
    weights = r.f64_array((k,), "the weights")
    means = r.f64_array((k, d), "the means")
    cov_shape = {"full": (k, d, d), "tied": (d, d), "diag": (k, d), "spherical": (k,)}[cov_type]
    covariances = r.f64_array(cov_shape, "the covariances")
    precisions_cholesky = r.f64_array(cov_shape, "the precision factors")
    r.finish()

    return PortableGMM(
        cov_type=cov_type,
        n_components=k,
        n_features=d,
        converged=converged,
        n_iter=n_iter,
        lower_bound=lower_bound,
        weights=weights,
        means=means,
        covariances=covariances,
        precisions_cholesky=precisions_cholesky,
    )


def gmm_weighted_log_prob(gmm: PortableGMM, X: np.ndarray) -> np.ndarray:
    """Compute ``log(weights[k]) + log N(X | mu_k, Sigma_k)`` of shape ``(N, K)``."""
    n, d = X.shape
    k = gmm.n_components
    log_prob = np.empty((n, k), dtype=np.float64)

    if gmm.cov_type == "full":
        for j in range(k):
            pc = gmm.precisions_cholesky[j]  # (D, D) upper triangular
            log_det = float(np.sum(np.log(np.diag(pc))))
            y = (X - gmm.means[j]) @ pc
            log_prob[:, j] = -0.5 * (d * math.log(2.0 * math.pi) + np.sum(y * y, axis=1)) + log_det
    elif gmm.cov_type == "tied":
        pc = gmm.precisions_cholesky  # (D, D)
        log_det = float(np.sum(np.log(np.diag(pc))))
        for j in range(k):
            y = (X - gmm.means[j]) @ pc
            log_prob[:, j] = -0.5 * (d * math.log(2.0 * math.pi) + np.sum(y * y, axis=1)) + log_det
    elif gmm.cov_type == "diag":
        pc = gmm.precisions_cholesky  # (K, D)
        log_det = np.sum(np.log(pc), axis=1)  # (K,)
        for j in range(k):
            y = (X - gmm.means[j]) * pc[j]
            log_prob[:, j] = (
                -0.5 * (d * math.log(2.0 * math.pi) + np.sum(y * y, axis=1)) + log_det[j]
            )
    else:  # spherical
        pc = gmm.precisions_cholesky  # (K,)
        log_det = d * np.log(pc)
        for j in range(k):
            diff = X - gmm.means[j]
            sq = np.sum(diff * diff, axis=1)
            log_prob[:, j] = (
                -0.5 * (d * math.log(2.0 * math.pi) + sq * (pc[j] * pc[j])) + log_det[j]
            )

    return log_prob + np.log(np.maximum(gmm.weights, 1e-300))[np.newaxis, :]


def gmm_score_samples(gmm: PortableGMM, X: np.ndarray) -> np.ndarray:
    wlp = gmm_weighted_log_prob(gmm, X)
    m = np.max(wlp, axis=1, keepdims=True)
    return (m[:, 0] + np.log(np.sum(np.exp(wlp - m), axis=1))).astype(np.float64)


def gmm_predict_proba(gmm: PortableGMM, X: np.ndarray) -> np.ndarray:
    wlp = gmm_weighted_log_prob(gmm, X)
    m = np.max(wlp, axis=1, keepdims=True)
    log_norm = m + np.log(np.sum(np.exp(wlp - m), axis=1, keepdims=True))
    return np.exp(wlp - log_norm)


def gmm_n_parameters(gmm: PortableGMM) -> int:
    k, d = gmm.n_components, gmm.n_features
    if gmm.cov_type == "full":
        cov_params = k * d * (d + 1) // 2
    elif gmm.cov_type == "tied":
        cov_params = d * (d + 1) // 2
    elif gmm.cov_type == "diag":
        cov_params = k * d
    else:
        cov_params = k
    return cov_params + k * d + (k - 1)


def gmm_sample(gmm: PortableGMM, n_samples: int) -> np.ndarray:
    rng = np.random.default_rng()
    k, d = gmm.n_components, gmm.n_features
    counts = rng.multinomial(n_samples, gmm.weights / np.sum(gmm.weights))
    parts: list[np.ndarray] = []
    for j in range(k):
        cnt = int(counts[j])
        if cnt == 0:
            continue
        if gmm.cov_type == "full":
            pts = rng.multivariate_normal(gmm.means[j], gmm.covariances[j], size=cnt)
        elif gmm.cov_type == "tied":
            pts = rng.multivariate_normal(gmm.means[j], gmm.covariances, size=cnt)
        elif gmm.cov_type == "diag":
            pts = gmm.means[j] + rng.standard_normal((cnt, d)) * np.sqrt(gmm.covariances[j])
        else:
            pts = gmm.means[j] + rng.standard_normal((cnt, d)) * math.sqrt(float(gmm.covariances[j]))
        parts.append(pts)
    return np.vstack(parts) if parts else np.empty((0, d), dtype=np.float64)


# ============================================================================
# RegressorChain (E3CHN001)
# ============================================================================


def encode_regressor_chain(
    base_type: str,
    n_features: int,
    order: list[int],
    estimators: list[Any],
    gp_kernel_type: str = "rbf",
    gp_alpha: float = 1e-10,
) -> EastBlob:
    w = BlobWriter(CHAIN_MAGIC)
    w.u8(CHAIN_BASE_TYPES[base_type])
    w.u64(n_features)
    w.u64(len(order))
    w.i64_vec(order)
    for est in estimators:
        if base_type == "xgboost":
            child = bytes(xgb_encode_reg(est))
        elif base_type == "lightgbm":
            child = bytes(lgb_encode_reg(est))
        elif base_type == "gp":
            child = bytes(encode_sklearn_gp(est, gp_kernel_type, gp_alpha))
        else:
            raise RuntimeError(f"unknown RegressorChain base estimator '{base_type}'")
        w.raw_bytes(child)
    return w.to_blob()


def predict_regressor_chain(blob: EastBlob | bytes, X: np.ndarray, fn: str) -> np.ndarray:
    r = BlobReader(blob, CHAIN_MAGIC, fn)
    bid = r.u8()
    if bid not in ID_TO_CHAIN_BASE:
        raise RuntimeError(f"{fn}: unknown RegressorChain base estimator id {bid}")
    base_type = ID_TO_CHAIN_BASE[bid]
    n_features = r.u64()
    n_targets = r.u64()
    order = r.i64_vec()
    order_list = [int(x) for x in order]
    if len(order_list) != n_targets or sorted(order_list) != list(range(n_targets)):
        raise RuntimeError(
            f"{fn}: corrupted RegressorChain blob: order is not a permutation of 0..{n_targets - 1}"
        )
    children = [r.raw_bytes() for _ in range(n_targets)]
    r.finish()
    # Every target column is written once: an order that is not a permutation
    # of the targets would leave columns of the output unwritten
    if not np.array_equal(np.sort(order), np.arange(n_targets)):
        raise r.corrupt(f"the target order {order.tolist()} is not an order of {n_targets} targets")

    if X.shape[1] != n_features:
        raise RuntimeError(f"{fn}: X has {X.shape[1]} features, expected {n_features}")

    n_samples = X.shape[0]
    Y_pred_chain = np.zeros((n_samples, n_targets), dtype=np.float64)
    X_aug = np.hstack([X, Y_pred_chain])
    for idx, child_bytes in enumerate(children):
        X_in = X_aug[:, : n_features + idx]
        child_blob = EastBlob(child_bytes)
        if base_type == "xgboost":
            model = xgb_load_reg(child_blob, fn)
            pred = np.asarray(model.predict(X_in), dtype=np.float64).ravel()
        elif base_type == "lightgbm":
            booster = lgb_load_reg(child_blob, fn)
            pred = np.asarray(booster.predict(X_in), dtype=np.float64).ravel()
        else:
            gp = decode_gp(child_blob, fn)
            pred, _ = predict_gp(gp, X_in, return_std=False)
        X_aug[:, n_features + idx] = pred

    out = np.empty((n_samples, n_targets), dtype=np.float64)
    for idx, target_col in enumerate(order_list):
        out[:, target_col] = X_aug[:, n_features + idx]
    return out


__all__ = [
    "SCALER_MAGIC",
    "ENCODER_MAGIC",
    "GMM_MAGIC",
    "CHAIN_MAGIC",
    "SCALER_STANDARD",
    "SCALER_MINMAX",
    "SCALER_ROBUST",
    "encode_scaler",
    "transform_scaler",
    "encode_label_encoder",
    "decode_label_encoder",
    "encode_ordinal_encoder",
    "decode_ordinal_encoder",
    "encode_sklearn_gmm",
    "decode_gmm",
    "gmm_predict_proba",
    "gmm_score_samples",
    "gmm_n_parameters",
    "gmm_sample",
    "encode_regressor_chain",
    "predict_regressor_chain",
]
