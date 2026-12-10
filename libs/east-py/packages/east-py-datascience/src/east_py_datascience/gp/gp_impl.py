#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Gaussian Process platform functions for East.

Provides Gaussian Process regression using scikit-learn, serialized in the
portable ``E3GPR001`` format shared with ``east-c-datascience``.
"""

from __future__ import annotations

import numpy as np
from east.runtime.platform import platform_function, platform_functions
from east.types.types import FloatType, MatrixType, VectorType
from east.types.values import (
    EastMatrix,
    EastStruct,
    EastVariant,
    EastVector,
)

from east_py_datascience._common import (
    expect_case,
    extra_guard,
    option_tag,
    quiet_warnings,
)
from east_py_datascience.gp._blob import decode_gp, encode_sklearn_gp, predict_gp
from east_py_datascience.types import (
    GPConfigType,
    GPModelBlobType,
    GPPredictResultType,
)

# ============================================================================
# Helpers
# ============================================================================


def _get_kernel(kernel_type: str):
    """The sklearn kernel (a constant times the base kernel) for a ``GPKernelType`` case."""
    from sklearn.gaussian_process.kernels import (
        RBF,
        ConstantKernel,
        DotProduct,
        Matern,
        RationalQuadratic,
    )

    kernel_map = {
        "rbf": ConstantKernel() * RBF(),
        "matern_1_2": ConstantKernel() * Matern(nu=0.5),
        "matern_3_2": ConstantKernel() * Matern(nu=1.5),
        "matern_5_2": ConstantKernel() * Matern(nu=2.5),
        "rational_quadratic": ConstantKernel() * RationalQuadratic(),
        "dot_product": ConstantKernel() * DotProduct(),
    }
    return kernel_map.get(kernel_type, ConstantKernel() * RBF())


_check_gp_support = extra_guard("sklearn", "gp", "Gaussian process")


# ============================================================================
# Platform Function Implementations
# ============================================================================


@platform_function(
    name="gp_train",
    inputs=[MatrixType(FloatType), VectorType(FloatType), GPConfigType],
    output=GPModelBlobType,
)
def gp_train(
    X: EastMatrix,
    y: EastVector,
    config: EastStruct,
) -> EastVariant:
    """Train a Gaussian Process regressor and return a portable model blob."""
    _check_gp_support()
    from sklearn.gaussian_process import GaussianProcessRegressor

    X_np = X.to_numpy()
    y_np = y.to_numpy()

    if X_np.shape[0] != y_np.shape[0]:
        raise RuntimeError(
            f"gp_train: X and y have different sample counts - "
            f"X has {X_np.shape[0]} samples, y has {y_np.shape[0]} samples"
        )

    n_features = X_np.shape[1]

    kernel_type = option_tag(config["kernel"], "rbf")
    kernel = _get_kernel(kernel_type)
    alpha = float(config["alpha"].unwrap_or(1e-10))
    n_restarts = int(config["n_restarts_optimizer"].unwrap_or(0))
    normalize_y = bool(config["normalize_y"].unwrap_or(False))
    random_state = config["random_state"].unwrap_or(None)
    if random_state is not None:
        random_state = int(random_state)

    try:
        with quiet_warnings():
            gp = GaussianProcessRegressor(
                kernel=kernel,
                alpha=alpha,
                n_restarts_optimizer=n_restarts,
                normalize_y=normalize_y,
                random_state=random_state,
            )
            gp.fit(X_np, y_np)
    except Exception as e:
        raise RuntimeError(
            f"gp_train: Training failed with X shape {X_np.shape} - {e}"
        ) from e

    return EastVariant(
        "gp_regressor",
        EastStruct(
            {
                "data": encode_sklearn_gp(gp, kernel_type, alpha),
                "n_features": n_features,
                "kernel_type": kernel_type,
            }
        ),
    )


@platform_function(
    name="gp_predict",
    inputs=[GPModelBlobType, MatrixType(FloatType)],
    output=VectorType(FloatType),
)
def gp_predict(
    model_blob: EastVariant,
    X: EastMatrix,
) -> EastVector:
    """Predict the posterior mean with a trained Gaussian Process regressor."""
    _check_gp_support()
    payload = expect_case(model_blob, "gp_regressor", "gp_predict")
    gp = decode_gp(payload["data"], "gp_predict")
    X_np = X.to_numpy()

    try:
        mean, _ = predict_gp(gp, X_np, return_std=False)
    except Exception as e:
        raise RuntimeError(
            f"gp_predict: Prediction failed with X shape {X_np.shape} - {e}"
        ) from e

    return EastVector(FloatType, mean.ravel().astype(np.float64))


@platform_function(
    name="gp_predict_std",
    inputs=[GPModelBlobType, MatrixType(FloatType)],
    output=GPPredictResultType,
)
def gp_predict_std(
    model_blob: EastVariant,
    X: EastMatrix,
) -> EastStruct:
    """Predict posterior mean and standard deviation with a trained GP regressor."""
    _check_gp_support()
    payload = expect_case(model_blob, "gp_regressor", "gp_predict_std")
    gp = decode_gp(payload["data"], "gp_predict_std")
    X_np = X.to_numpy()

    try:
        mean, std = predict_gp(gp, X_np, return_std=True)
    except Exception as e:
        raise RuntimeError(
            f"gp_predict_std: Prediction failed with X shape {X_np.shape} - {e}"
        ) from e

    assert std is not None
    return EastStruct(
        {
            "mean": EastVector(FloatType, mean.ravel().astype(np.float64)),
            "std": EastVector(FloatType, std.ravel().astype(np.float64)),
        }
    )


# ============================================================================
# Platform Function Registration
# ============================================================================

gp_impl = platform_functions(__name__)

__all__ = [
    "gp_impl",
]
