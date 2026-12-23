#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Bidirectional cross-runner portable blob interchange: trains XGBoost,
LightGBM, GP, Scipy, Sklearn, and PyMC models on east-c-datascience, records
east-c's own numerical predictions/summaries alongside each blob, reads the
saved blobs back into east-py-datascience, and verifies Python decodes and
matches east-c's outputs tightly.

When ``EAST_C_INTERCHANGE_REQUIRED=1`` is set (as in CI), missing binaries fail
instead of skipping.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import numpy as np
import pytest
from east import East, none, some, variant
from east.serialization.json import decode_json_for, encode_json_for
from east.types.type_of_type import IRType
from east.types.types import (
    ArrayType,
    BooleanType,
    FloatType,
    IntegerType,
    MatrixType,
    StructType,
    VectorType,
)
from east.types.values import EastArray, EastMatrix, EastStruct, EastVector
from east_py_datascience import (
    gp_predict,
    gp_predict_std,
    gp_train,
    lightgbm_predict,
    lightgbm_predict_class,
    lightgbm_predict_proba,
    lightgbm_train_classifier,
    lightgbm_train_regressor,
    pymc_diagnostics,
    pymc_posterior_predictive_check,
    pymc_posterior_summary,
    pymc_predict,
    pymc_train_hierarchical,
    pymc_train_multi_layer,
    pymc_train_regression,
    scipy_interpolate_1d_fit,
    scipy_interpolate_1d_predict,
    scipy_kde_evaluate,
    scipy_kde_fit,
    sklearn_gmm_aic,
    sklearn_gmm_bic,
    sklearn_gmm_fit,
    sklearn_gmm_predict_proba,
    sklearn_gmm_score_samples,
    sklearn_label_encoder_fit,
    sklearn_label_encoder_inverse_transform,
    sklearn_label_encoder_transform,
    sklearn_min_max_scaler_fit,
    sklearn_min_max_scaler_transform,
    sklearn_ordinal_encoder_fit,
    sklearn_ordinal_encoder_transform,
    sklearn_regressor_chain_predict,
    sklearn_regressor_chain_train,
    sklearn_robust_scaler_fit,
    sklearn_robust_scaler_transform,
    sklearn_standard_scaler_fit,
    sklearn_standard_scaler_transform,
    xgboost_predict,
    xgboost_predict_class,
    xgboost_predict_proba,
    xgboost_predict_quantile,
    xgboost_train_classifier,
    xgboost_train_quantile,
    xgboost_train_regressor,
)
from east_py_datascience.gp.gp_impl import GPConfigType
from east_py_datascience.lightgbm.lightgbm_impl import LightGBMConfigType
from east_py_datascience.pymc.pymc_impl import (
    PyMCHierarchicalConfigType,
    PyMCModelBlobType,
    PyMCMultiLayerConfigType,
    PyMCNamedDataType,
    PyMCObservedFitType,
    PyMCParameterSummaryType,
    PyMCPredictConfigType,
    PyMCRegressionConfigType,
)
from east_py_datascience.scipy.scipy_impl import InterpolateConfigType, KdeConfigType
from east_py_datascience.sklearn.sklearn import GMMConfigType, RegressorChainConfigType
from east_py_datascience.types import (
    GPModelBlobType,
    LightGBMModelBlobType,
    ScipyModelBlobType,
    SklearnModelBlobType,
    XGBoostConfigType,
    XGBoostModelBlobType,
    XGBoostQuantileConfigType,
    XGBoostQuantilePredictResultType,
)


def _find_east_c() -> tuple[Path, Path] | None:
    env_bin = os.environ.get("EAST_C_BIN")
    env_pkg = os.environ.get("EAST_C_PACKAGE_PATH")
    if env_bin and env_pkg:
        cli = Path(env_bin)
        ds_dir = Path(env_pkg)
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file()
            or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    repo_root = Path(__file__).resolve().parents[5]
    for build_dir in ("build-datascience", "build"):
        cli = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-cli" / "east-c"
        ds_dir = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-datascience"
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file()
            or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    return None


def _mat(rows: list[list[float]]) -> EastMatrix:
    return EastMatrix(FloatType, np.array(rows, dtype=np.float64))


def _bmat(rows: list[list[bool]]) -> EastMatrix:
    return EastMatrix(BooleanType, np.array(rows, dtype=bool))


def _vec_f(vals: list[float]) -> EastVector:
    return EastVector(FloatType, np.array(vals, dtype=np.float64))


def _vec_i(vals: list[int]) -> EastVector:
    return EastVector(IntegerType, np.array(vals, dtype=np.int64))


# Shared test inputs evaluated identically on east-c (inside IR) and east-py.
X_LGB_TEST = [[2.5, 0.0], [7.5, 1.0], [10.5, 1.0]]
X_CLF_TEST = [[0.2, 0.3], [10.3, 10.2], [20.5, 0.4]]
X_BIN_TEST = [[0.2, 0.1], [9.8, 10.1]]
X_GP_TEST = [[0.5], [2.5], [4.5]]
X_INTERP_TEST = [0.5, 1.5, 2.5, 3.5]
X_KDE_TEST = [1.0, 2.0, 3.0]
X_SC_TEST = [[1.5, 15.0], [4.5, 45.0]]
X_LE_TEST = [30, 10, 20]
X_OE_TEST = [[20.0, 100.0], [10.0, 200.0]]
X_GMM_TEST = [[0.05, 0.05], [5.05, 4.95]]
X_CH_TEST = [[2.0, 1.0], [4.0, 2.0]]
X_PMC_REG_TEST = [[1.0, 0.5], [3.0, 1.5], [5.0, 2.5]]
Y_PMC_REG_OBS = [[3.5, 2.0], [9.5, 5.0], [15.5, 8.0]]
X_PMC_HIER_TEST = [[1.0], [3.0]]
X_PMC_ML_TEST = [[1.0, 2.0], [3.0, 4.0]]


ResultType = StructType([
    # LightGBM (regressor, 3-class, binary)
    ("lgb_reg", LightGBMModelBlobType),
    ("lgb_reg_pred", VectorType(FloatType)),
    ("lgb_clf", LightGBMModelBlobType),
    ("lgb_clf_cls", VectorType(IntegerType)),
    ("lgb_clf_proba", MatrixType(FloatType)),
    ("lgb_bin", LightGBMModelBlobType),
    ("lgb_bin_cls", VectorType(IntegerType)),
    ("lgb_bin_proba", MatrixType(FloatType)),
    # XGBoost (regressor, 3-class, binary, quantile)
    ("xgb_reg", XGBoostModelBlobType),
    ("xgb_reg_pred", VectorType(FloatType)),
    ("xgb_clf", XGBoostModelBlobType),
    ("xgb_clf_cls", VectorType(IntegerType)),
    ("xgb_clf_proba", MatrixType(FloatType)),
    ("xgb_bin", XGBoostModelBlobType),
    ("xgb_bin_cls", VectorType(IntegerType)),
    ("xgb_bin_proba", MatrixType(FloatType)),
    ("xgb_q", XGBoostModelBlobType),
    ("xgb_q_pred", XGBoostQuantilePredictResultType),
    # GP (RBF, Matern 3/2 normalize_y=False, RationalQuadratic, DotProduct)
    ("gp_rbf", GPModelBlobType),
    ("gp_rbf_mean", VectorType(FloatType)),
    ("gp_rbf_std", VectorType(FloatType)),
    ("gp_m32", GPModelBlobType),
    ("gp_m32_mean", VectorType(FloatType)),
    ("gp_m32_std", VectorType(FloatType)),
    ("gp_rq", GPModelBlobType),
    ("gp_rq_mean", VectorType(FloatType)),
    ("gp_dot", GPModelBlobType),
    ("gp_dot_mean", VectorType(FloatType)),
    # Scipy (cubic, linear, quadratic interp1d + KDE)
    ("interp_cubic", ScipyModelBlobType),
    ("interp_cubic_y", VectorType(FloatType)),
    ("interp_linear", ScipyModelBlobType),
    ("interp_linear_y", VectorType(FloatType)),
    ("interp_quad", ScipyModelBlobType),
    ("interp_quad_y", VectorType(FloatType)),
    ("kde", ScipyModelBlobType),
    ("kde_y", VectorType(FloatType)),
    # Sklearn scalers & encoders
    ("std_scaler", SklearnModelBlobType),
    ("std_out", MatrixType(FloatType)),
    ("mm_scaler", SklearnModelBlobType),
    ("mm_out", MatrixType(FloatType)),
    ("rob_scaler", SklearnModelBlobType),
    ("rob_out", MatrixType(FloatType)),
    ("le", SklearnModelBlobType),
    ("le_enc", VectorType(IntegerType)),
    ("oe", SklearnModelBlobType),
    ("oe_out", MatrixType(FloatType)),
    # Sklearn GMM (all 4 covariance types)
    ("gmm_full", SklearnModelBlobType),
    ("gmm_full_proba", MatrixType(FloatType)),
    ("gmm_full_scores", VectorType(FloatType)),
    ("gmm_full_bic", FloatType),
    ("gmm_full_aic", FloatType),
    ("gmm_tied", SklearnModelBlobType),
    ("gmm_tied_proba", MatrixType(FloatType)),
    ("gmm_tied_bic", FloatType),
    ("gmm_diag", SklearnModelBlobType),
    ("gmm_diag_proba", MatrixType(FloatType)),
    ("gmm_diag_bic", FloatType),
    ("gmm_sph", SklearnModelBlobType),
    ("gmm_sph_proba", MatrixType(FloatType)),
    ("gmm_sph_bic", FloatType),
    # Sklearn RegressorChain (GP, XGBoost, LightGBM)
    ("chain_gp", SklearnModelBlobType),
    ("chain_gp_pred", MatrixType(FloatType)),
    ("chain_xgb", SklearnModelBlobType),
    ("chain_xgb_pred", MatrixType(FloatType)),
    ("chain_lgb", SklearnModelBlobType),
    ("chain_lgb_pred", MatrixType(FloatType)),
    # PyMC (regression F=2 T=2 studentt, hierarchical partial, 2-layer multi-layer)
    ("pymc_reg", PyMCModelBlobType),
    ("pymc_reg_pred", MatrixType(FloatType)),
    ("pymc_reg_sum", ArrayType(PyMCParameterSummaryType)),
    ("pymc_reg_ppc", ArrayType(PyMCObservedFitType)),
    ("pymc_hier", PyMCModelBlobType),
    ("pymc_hier_pred", MatrixType(FloatType)),
    ("pymc_ml", PyMCModelBlobType),
    ("pymc_ml_pred1", MatrixType(FloatType)),
    ("pymc_ml_pred2", MatrixType(FloatType)),
])


def _xgb_cfg(n_est: int = 12) -> EastStruct:
    return EastStruct({
        "n_estimators": some(n_est),
        "max_depth": some(2),
        "learning_rate": some(0.25),
        "min_child_weight": none,
        "subsample": none,
        "colsample_bytree": none,
        "reg_alpha": none,
        "reg_lambda": none,
        "gamma": none,
        "random_state": some(7),
        "n_jobs": some(1),
        "sample_weight": none,
        "categorical_features": none,
        "categorical_n": none,
        "max_cat_to_onehot": none,
        "max_cat_threshold": none,
        "scale_pos_weight": none,
    })


def _lgb_cfg(n_est: int = 12) -> EastStruct:
    return EastStruct({
        "n_estimators": some(n_est),
        "num_leaves": some(4),
        "max_depth": some(2),
        "learning_rate": some(0.25),
        "min_child_samples": some(2),
        "subsample": none,
        "colsample_bytree": none,
        "reg_alpha": none,
        "reg_lambda": none,
        "random_state": some(7),
        "n_jobs": some(1),
    })


def _gp_cfg(kernel: str, normalize_y: bool = True) -> EastStruct:
    return EastStruct({
        "kernel": some(variant(kernel, None)),
        "alpha": some(1e-4),
        "n_restarts_optimizer": some(1),
        "normalize_y": some(normalize_y),
        "random_state": some(42),
    })


def _gmm_cfg(cov_type: str) -> EastStruct:
    return EastStruct({
        "n_components": some(2),
        "covariance_type": some(variant(cov_type, None)),
        "max_iter": some(100),
        "n_init": some(2),
        "tol": some(1e-4),
        "reg_covar": some(1e-6),
        "random_state": some(42),
    })


@East.function([], ResultType)
def _train_all_models(b):
    X_reg = b.const(_mat([
        [1.0, 0.0], [2.0, 1.0], [3.0, 0.0], [4.0, 1.0],
        [5.0, 0.0], [6.0, 1.0], [7.0, 0.0], [8.0, 1.0],
        [9.0, 0.0], [10.0, 1.0], [11.0, 0.0], [12.0, 1.0],
    ]))
    y_reg = b.const(_vec_f([3.0, 6.0, 7.0, 10.0, 11.0, 14.0, 15.0, 18.0, 19.0, 22.0, 23.0, 26.0]))
    X_reg_t = b.const(_mat(X_LGB_TEST))

    X_clf = b.const(_mat([
        [0.0, 0.0], [0.5, 0.5], [0.8, 0.2], [1.0, 0.9],
        [10.0, 10.0], [10.5, 10.5], [10.8, 10.2], [11.0, 10.9],
        [20.0, 0.0], [20.5, 0.5], [20.8, 0.2], [21.0, 0.9],
    ]))
    y_clf = b.const(_vec_i([1, 1, 1, 1, 3, 3, 3, 3, 7, 7, 7, 7]))
    X_clf_t = b.const(_mat(X_CLF_TEST))

    X_bin = b.const(_mat([
        [0.0, 0.0], [0.3, 0.2], [0.7, 0.5], [1.0, 0.8],
        [9.0, 9.5], [9.6, 10.0], [10.2, 9.8], [10.8, 10.5],
    ]))
    y_bin = b.const(_vec_i([0, 0, 0, 0, 1, 1, 1, 1]))
    X_bin_t = b.const(_mat(X_BIN_TEST))

    lgb_cfg = b.const(_lgb_cfg(), LightGBMConfigType)
    lgb_reg = b.let(lightgbm_train_regressor(X_reg, y_reg, lgb_cfg))
    lgb_reg_pred = b.let(lightgbm_predict(lgb_reg, X_reg_t))
    lgb_clf = b.let(lightgbm_train_classifier(X_clf, y_clf, lgb_cfg))
    lgb_clf_cls = b.let(lightgbm_predict_class(lgb_clf, X_clf_t))
    lgb_clf_proba = b.let(lightgbm_predict_proba(lgb_clf, X_clf_t))
    lgb_bin = b.let(lightgbm_train_classifier(X_bin, y_bin, lgb_cfg))
    lgb_bin_cls = b.let(lightgbm_predict_class(lgb_bin, X_bin_t))
    lgb_bin_proba = b.let(lightgbm_predict_proba(lgb_bin, X_bin_t))

    xgb_cfg = b.const(_xgb_cfg(), XGBoostConfigType)
    xgb_reg = b.let(xgboost_train_regressor(X_reg, y_reg, xgb_cfg))
    xgb_reg_pred = b.let(xgboost_predict(xgb_reg, X_reg_t))
    xgb_clf = b.let(xgboost_train_classifier(X_clf, y_clf, xgb_cfg))
    xgb_clf_cls = b.let(xgboost_predict_class(xgb_clf, X_clf_t))
    xgb_clf_proba = b.let(xgboost_predict_proba(xgb_clf, X_clf_t))
    xgb_bin = b.let(xgboost_train_classifier(X_bin, y_bin, xgb_cfg))
    xgb_bin_cls = b.let(xgboost_predict_class(xgb_bin, X_bin_t))
    xgb_bin_proba = b.let(xgboost_predict_proba(xgb_bin, X_bin_t))
    xgb_q_cfg = b.const(EastStruct({
        "quantiles": _vec_f([0.1, 0.5, 0.9]),
        "n_estimators": some(12),
        "max_depth": some(2),
        "learning_rate": some(0.25),
        "min_child_weight": none,
        "subsample": none,
        "colsample_bytree": none,
        "reg_alpha": none,
        "reg_lambda": none,
        "gamma": none,
        "random_state": some(7),
        "n_jobs": some(1),
        "sample_weight": none,
        "categorical_features": none,
        "categorical_n": none,
        "max_cat_to_onehot": none,
        "max_cat_threshold": none,
    }), XGBoostQuantileConfigType)
    xgb_q = b.let(xgboost_train_quantile(X_reg, y_reg, xgb_q_cfg))
    xgb_q_pred = b.let(xgboost_predict_quantile(xgb_q, X_reg_t))

    X_gp = b.const(_mat([[0.0], [1.0], [2.0], [3.0], [4.0], [5.0]]))
    y_gp = b.const(_vec_f([0.0, 1.0, 4.0, 9.0, 16.0, 25.0]))
    X_gp_t = b.const(_mat(X_GP_TEST))
    gp_rbf = b.let(gp_train(X_gp, y_gp, b.const(_gp_cfg("rbf", True), GPConfigType)))
    gp_rbf_res = b.let(gp_predict_std(gp_rbf, X_gp_t))
    gp_m32 = b.let(gp_train(X_gp, y_gp, b.const(_gp_cfg("matern_3_2", False), GPConfigType)))
    gp_m32_res = b.let(gp_predict_std(gp_m32, X_gp_t))
    gp_rq = b.let(gp_train(X_gp, y_gp, b.const(_gp_cfg("rational_quadratic", True), GPConfigType)))
    gp_rq_mean = b.let(gp_predict(gp_rq, X_gp_t))
    gp_dot = b.let(gp_train(X_gp, y_gp, b.const(_gp_cfg("dot_product", False), GPConfigType)))
    gp_dot_mean = b.let(gp_predict(gp_dot, X_gp_t))

    ix = b.const(_vec_f([0.0, 1.0, 2.0, 3.0, 4.0]))
    iy = b.const(_vec_f([0.0, 1.0, 4.0, 9.0, 16.0]))
    iq = b.const(_vec_f(X_INTERP_TEST))
    interp_cubic = b.let(scipy_interpolate_1d_fit(
        ix, iy, b.const(EastStruct({"kind": some(variant("cubic", None))}), InterpolateConfigType),
    ))
    interp_cubic_y = b.let(scipy_interpolate_1d_predict(interp_cubic, iq))
    interp_linear = b.let(scipy_interpolate_1d_fit(
        ix, iy, b.const(EastStruct({"kind": some(variant("linear", None))}), InterpolateConfigType),
    ))
    interp_linear_y = b.let(scipy_interpolate_1d_predict(interp_linear, iq))
    interp_quad = b.let(scipy_interpolate_1d_fit(
        ix, iy, b.const(EastStruct({"kind": some(variant("quadratic", None))}), InterpolateConfigType),
    ))
    interp_quad_y = b.let(scipy_interpolate_1d_predict(interp_quad, iq))

    kde = b.let(scipy_kde_fit(
        b.const(_vec_f([1.0, 1.2, 1.5, 1.8, 2.0, 2.2, 2.5, 2.8, 3.0])),
        b.const(EastStruct({"bandwidth": none, "bandwidth_scalar": none, "weights": none}), KdeConfigType),
    ))
    kde_y = b.let(scipy_kde_evaluate(kde, b.const(_vec_f(X_KDE_TEST))))

    X_sc = b.const(_mat([[1.0, 10.0], [2.0, 20.0], [3.0, 30.0], [4.0, 40.0], [5.0, 50.0]]))
    X_sc_t = b.const(_mat(X_SC_TEST))
    std_scaler = b.let(sklearn_standard_scaler_fit(X_sc))
    std_out = b.let(sklearn_standard_scaler_transform(std_scaler, X_sc_t))
    mm_scaler = b.let(sklearn_min_max_scaler_fit(X_sc))
    mm_out = b.let(sklearn_min_max_scaler_transform(mm_scaler, X_sc_t))
    rob_scaler = b.let(sklearn_robust_scaler_fit(X_sc))
    rob_out = b.let(sklearn_robust_scaler_transform(rob_scaler, X_sc_t))

    le = b.let(sklearn_label_encoder_fit(b.const(_vec_i([10, 30, 20, 10]))))
    le_enc = b.let(sklearn_label_encoder_transform(le, b.const(_vec_i(X_LE_TEST))))
    oe = b.let(sklearn_ordinal_encoder_fit(b.const(_mat([[10.0, 100.0], [20.0, 200.0], [10.0, 200.0]]))))
    oe_out = b.let(sklearn_ordinal_encoder_transform(oe, b.const(_mat(X_OE_TEST))))

    X_gmm = b.const(_mat([
        [0.0, 0.0], [0.2, -0.1], [-0.2, 0.1], [0.1, 0.2], [-0.1, -0.2], [0.3, 0.0],
        [5.0, 5.0], [5.2, 4.9], [4.8, 5.1], [5.1, 5.2], [4.9, 4.8], [5.3, 5.0],
    ]))
    X_gmm_t = b.const(_mat(X_GMM_TEST))
    gmm_full = b.let(sklearn_gmm_fit(X_gmm, b.const(_gmm_cfg("full"), GMMConfigType)))
    gmm_full_proba = b.let(sklearn_gmm_predict_proba(gmm_full, X_gmm_t))
    gmm_full_scores = b.let(sklearn_gmm_score_samples(gmm_full, X_gmm_t))
    gmm_full_bic = b.let(sklearn_gmm_bic(gmm_full, X_gmm_t))
    gmm_full_aic = b.let(sklearn_gmm_aic(gmm_full, X_gmm_t))
    gmm_tied = b.let(sklearn_gmm_fit(X_gmm, b.const(_gmm_cfg("tied"), GMMConfigType)))
    gmm_tied_proba = b.let(sklearn_gmm_predict_proba(gmm_tied, X_gmm_t))
    gmm_tied_bic = b.let(sklearn_gmm_bic(gmm_tied, X_gmm_t))
    gmm_diag = b.let(sklearn_gmm_fit(X_gmm, b.const(_gmm_cfg("diag"), GMMConfigType)))
    gmm_diag_proba = b.let(sklearn_gmm_predict_proba(gmm_diag, X_gmm_t))
    gmm_diag_bic = b.let(sklearn_gmm_bic(gmm_diag, X_gmm_t))
    gmm_sph = b.let(sklearn_gmm_fit(X_gmm, b.const(_gmm_cfg("spherical"), GMMConfigType)))
    gmm_sph_proba = b.let(sklearn_gmm_predict_proba(gmm_sph, X_gmm_t))
    gmm_sph_bic = b.let(sklearn_gmm_bic(gmm_sph, X_gmm_t))

    X_ch = b.const(_mat([
        [1.0, 0.5], [2.0, 1.0], [3.0, 1.5], [4.0, 2.0], [5.0, 2.5], [6.0, 3.0],
    ]))
    Y_ch = b.const(_mat([
        [2.0, 5.0], [4.0, 9.0], [6.0, 13.0], [8.0, 17.0], [10.0, 21.0], [12.0, 25.0],
    ]))
    X_ch_t = b.const(_mat(X_CH_TEST))
    chain_gp = b.let(sklearn_regressor_chain_train(
        X_ch, Y_ch, b.const(EastStruct({
            "base_estimator": variant("gp", _gp_cfg("rbf", True)),
            "order": some(EastArray(IntegerType, [1, 0])),
            "random_state": some(42),
        }), RegressorChainConfigType),
    ))
    chain_gp_pred = b.let(sklearn_regressor_chain_predict(chain_gp, X_ch_t))
    chain_xgb = b.let(sklearn_regressor_chain_train(
        X_ch, Y_ch, b.const(EastStruct({
            "base_estimator": variant("xgboost", _xgb_cfg(10)),
            "order": some(EastArray(IntegerType, [1, 0])),
            "random_state": some(42),
        }), RegressorChainConfigType),
    ))
    chain_xgb_pred = b.let(sklearn_regressor_chain_predict(chain_xgb, X_ch_t))
    chain_lgb = b.let(sklearn_regressor_chain_train(
        X_ch, Y_ch, b.const(EastStruct({
            "base_estimator": variant("lightgbm", _lgb_cfg(10)),
            "order": some(EastArray(IntegerType, [1, 0])),
            "random_state": some(42),
        }), RegressorChainConfigType),
    ))
    chain_lgb_pred = b.let(sklearn_regressor_chain_predict(chain_lgb, X_ch_t))

    # PyMC regression (F=2, T=2, studentt)
    X_pmc_reg = b.const(_mat([
        [1.0, 0.5], [2.0, 1.0], [3.0, 1.5], [4.0, 2.0], [5.0, 2.5], [6.0, 3.0],
    ]))
    Y_pmc_reg = b.const(_mat([
        [3.5, 2.0], [6.5, 3.5], [9.5, 5.0], [12.5, 6.5], [15.5, 8.0], [18.5, 9.5],
    ]))
    pymc_reg = b.let(pymc_train_regression(
        X_pmc_reg, Y_pmc_reg, b.const(EastStruct({
            "prior": none,
            "likelihood": some(variant("studentt", None)),
            "include_intercept": some(True),
            "samples": some(60),
            "tune": some(50),
            "chains": some(2),
            "target_accept": none,
        }), PyMCRegressionConfigType),
    ))
    pmc_pred_cfg = b.const(EastStruct({"layer": none, "n_samples": some(40)}), PyMCPredictConfigType)
    pymc_reg_pred = b.let(pymc_predict(pymc_reg, b.const(_mat(X_PMC_REG_TEST)), pmc_pred_cfg))
    pymc_reg_sum = b.let(pymc_posterior_summary(pymc_reg))
    pymc_reg_ppc = b.let(pymc_posterior_predictive_check(
        pymc_reg, b.const(_mat(X_PMC_REG_TEST)), b.const(_mat(Y_PMC_REG_OBS)),
    ))

    # PyMC hierarchical (partial pooling)
    X_pmc_h = b.const(_mat([[1.0], [2.0], [3.0], [1.0], [2.0], [3.0]]))
    Y_pmc_h = b.const(_mat([[2.0], [4.0], [6.0], [3.0], [6.0], [9.0]]))
    g_pmc_h = b.const(_vec_i([0, 0, 0, 1, 1, 1]))
    pymc_hier = b.let(pymc_train_hierarchical(
        X_pmc_h, Y_pmc_h, g_pmc_h, b.const(EastStruct({
            "prior": none,
            "likelihood": none,
            "pooling": some(variant("partial", None)),
            "samples": some(50),
            "tune": some(40),
            "chains": some(2),
            "target_accept": none,
        }), PyMCHierarchicalConfigType),
    ))
    pymc_hier_pred = b.let(pymc_predict(pymc_hier, b.const(_mat(X_PMC_HIER_TEST)), pmc_pred_cfg))

    # PyMC 2-layer multi-layer with structural mask
    ml_data = b.const(EastArray(PyMCNamedDataType, [
        EastStruct({"name": "X1", "data": _mat([[1.0, 2.0], [2.0, 1.0], [3.0, 4.0], [4.0, 3.0]])}),
        EastStruct({"name": "Y1", "data": _mat([[2.0], [4.0], [6.0], [8.0]])}),
        EastStruct({"name": "X2", "data": _mat([[1.0, 2.0], [2.0, 3.0], [3.0, 4.0], [4.0, 5.0]])}),
        EastStruct({"name": "Y2", "data": _mat([[3.0], [5.0], [7.0], [9.0]])}),
    ]))
    pymc_ml = b.let(pymc_train_multi_layer(
        ml_data, b.const(EastStruct({
            "layers": [
                {"name": "layer1", "input": "X1", "output": "Y1", "parameter": "W1", "likelihood": none},
                {"name": "layer2", "input": "X2", "output": "Y2", "parameter": "W2", "likelihood": none},
            ],
            "priors": none,
            "masks": some([{"name": "W1", "mask": _bmat([[True], [False]])}]),
            "samples": some(50),
            "tune": some(40),
            "chains": some(2),
            "target_accept": none,
            "force_full_mcmc": some(True),
            "fallback_l1_alpha": none,
        }), PyMCMultiLayerConfigType),
    ))
    pymc_ml_pred1 = b.let(pymc_predict(
        pymc_ml, b.const(_mat(X_PMC_ML_TEST)),
        b.const(EastStruct({"layer": some("layer1"), "n_samples": some(40)}), PyMCPredictConfigType),
    ))
    pymc_ml_pred2 = b.let(pymc_predict(
        pymc_ml, b.const(_mat(X_PMC_ML_TEST)),
        b.const(EastStruct({"layer": some("layer2"), "n_samples": some(40)}), PyMCPredictConfigType),
    ))

    return {
        "lgb_reg": lgb_reg, "lgb_reg_pred": lgb_reg_pred,
        "lgb_clf": lgb_clf, "lgb_clf_cls": lgb_clf_cls, "lgb_clf_proba": lgb_clf_proba,
        "lgb_bin": lgb_bin, "lgb_bin_cls": lgb_bin_cls, "lgb_bin_proba": lgb_bin_proba,
        "xgb_reg": xgb_reg, "xgb_reg_pred": xgb_reg_pred,
        "xgb_clf": xgb_clf, "xgb_clf_cls": xgb_clf_cls, "xgb_clf_proba": xgb_clf_proba,
        "xgb_bin": xgb_bin, "xgb_bin_cls": xgb_bin_cls, "xgb_bin_proba": xgb_bin_proba,
        "xgb_q": xgb_q, "xgb_q_pred": xgb_q_pred,
        "gp_rbf": gp_rbf, "gp_rbf_mean": gp_rbf_res.field("mean"), "gp_rbf_std": gp_rbf_res.field("std"),
        "gp_m32": gp_m32, "gp_m32_mean": gp_m32_res.field("mean"), "gp_m32_std": gp_m32_res.field("std"),
        "gp_rq": gp_rq, "gp_rq_mean": gp_rq_mean,
        "gp_dot": gp_dot, "gp_dot_mean": gp_dot_mean,
        "interp_cubic": interp_cubic, "interp_cubic_y": interp_cubic_y,
        "interp_linear": interp_linear, "interp_linear_y": interp_linear_y,
        "interp_quad": interp_quad, "interp_quad_y": interp_quad_y,
        "kde": kde, "kde_y": kde_y,
        "std_scaler": std_scaler, "std_out": std_out,
        "mm_scaler": mm_scaler, "mm_out": mm_out,
        "rob_scaler": rob_scaler, "rob_out": rob_out,
        "le": le, "le_enc": le_enc,
        "oe": oe, "oe_out": oe_out,
        "gmm_full": gmm_full, "gmm_full_proba": gmm_full_proba, "gmm_full_scores": gmm_full_scores,
        "gmm_full_bic": gmm_full_bic, "gmm_full_aic": gmm_full_aic,
        "gmm_tied": gmm_tied, "gmm_tied_proba": gmm_tied_proba, "gmm_tied_bic": gmm_tied_bic,
        "gmm_diag": gmm_diag, "gmm_diag_proba": gmm_diag_proba, "gmm_diag_bic": gmm_diag_bic,
        "gmm_sph": gmm_sph, "gmm_sph_proba": gmm_sph_proba, "gmm_sph_bic": gmm_sph_bic,
        "chain_gp": chain_gp, "chain_gp_pred": chain_gp_pred,
        "chain_xgb": chain_xgb, "chain_xgb_pred": chain_xgb_pred,
        "chain_lgb": chain_lgb, "chain_lgb_pred": chain_lgb_pred,
        "pymc_reg": pymc_reg, "pymc_reg_pred": pymc_reg_pred,
        "pymc_reg_sum": pymc_reg_sum, "pymc_reg_ppc": pymc_reg_ppc,
        "pymc_hier": pymc_hier, "pymc_hier_pred": pymc_hier_pred,
        "pymc_ml": pymc_ml, "pymc_ml_pred1": pymc_ml_pred1, "pymc_ml_pred2": pymc_ml_pred2,
    }


def test_east_c_trained_blobs_decode_and_predict_in_east_py(tmp_path: Path) -> None:
    found = _find_east_c()
    if found is None:
        if os.environ.get("EAST_C_INTERCHANGE_REQUIRED") == "1":
            pytest.fail("EAST_C_INTERCHANGE_REQUIRED=1 but east-c + east-c-datascience was not found")
        pytest.skip("east-c with east-c-datascience is not built in this checkout")
    cli, ds_dir = found

    ir_path = tmp_path / "train_all.json"
    out_path = tmp_path / "models.json"
    # The program as IR JSON itself: the one form every runner reads from a .json file
    ir_path.write_bytes(encode_json_for(IRType)(_train_all_models._east_ir))

    env = dict(os.environ, EAST_C_PACKAGE_PATH=str(ds_dir))
    proc = subprocess.run(
        [str(cli), "run", str(ir_path), "-p", "east-c-datascience", "-o", str(out_path)],
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"east-c failed:\nstdout={proc.stdout}\nstderr={proc.stderr}"

    m = decode_json_for(ResultType)(out_path.read_bytes())

    # ---- LightGBM (exact numerical match east-c vs east-py) ----
    np.testing.assert_allclose(
        lightgbm_predict(m["lgb_reg"], _mat(X_LGB_TEST)).to_numpy(),
        m["lgb_reg_pred"].to_numpy(), rtol=1e-6, atol=1e-6,
    )
    assert list(lightgbm_predict_class(m["lgb_clf"], _mat(X_CLF_TEST)).to_numpy()) == list(m["lgb_clf_cls"].to_numpy())
    assert list(m["lgb_clf_cls"].to_numpy()) == [1, 3, 7]
    np.testing.assert_allclose(
        lightgbm_predict_proba(m["lgb_clf"], _mat(X_CLF_TEST)).to_numpy(),
        m["lgb_clf_proba"].to_numpy(), rtol=1e-6, atol=1e-6,
    )
    assert list(lightgbm_predict_class(m["lgb_bin"], _mat(X_BIN_TEST)).to_numpy()) == list(m["lgb_bin_cls"].to_numpy())
    assert list(m["lgb_bin_cls"].to_numpy()) == [0, 1]
    np.testing.assert_allclose(
        lightgbm_predict_proba(m["lgb_bin"], _mat(X_BIN_TEST)).to_numpy(),
        m["lgb_bin_proba"].to_numpy(), rtol=1e-6, atol=1e-6,
    )

    # ---- XGBoost (regressor, 3-class, binary, quantile) ----
    np.testing.assert_allclose(
        xgboost_predict(m["xgb_reg"], _mat(X_LGB_TEST)).to_numpy(),
        m["xgb_reg_pred"].to_numpy(), rtol=1e-5, atol=1e-5,
    )
    assert list(xgboost_predict_class(m["xgb_clf"], _mat(X_CLF_TEST)).to_numpy()) == list(m["xgb_clf_cls"].to_numpy())
    assert list(m["xgb_clf_cls"].to_numpy()) == [1, 3, 7]
    np.testing.assert_allclose(
        xgboost_predict_proba(m["xgb_clf"], _mat(X_CLF_TEST)).to_numpy(),
        m["xgb_clf_proba"].to_numpy(), rtol=1e-5, atol=1e-5,
    )
    assert list(xgboost_predict_class(m["xgb_bin"], _mat(X_BIN_TEST)).to_numpy()) == list(m["xgb_bin_cls"].to_numpy())
    assert list(m["xgb_bin_cls"].to_numpy()) == [0, 1]
    np.testing.assert_allclose(
        xgboost_predict_proba(m["xgb_bin"], _mat(X_BIN_TEST)).to_numpy(),
        m["xgb_bin_proba"].to_numpy(), rtol=1e-5, atol=1e-5,
    )
    py_q = xgboost_predict_quantile(m["xgb_q"], _mat(X_LGB_TEST))
    np.testing.assert_allclose(
        py_q["quantiles"].to_numpy(), m["xgb_q_pred"]["quantiles"].to_numpy(), rtol=1e-6, atol=1e-6,
    )
    np.testing.assert_allclose(
        py_q["predictions"].to_numpy(), m["xgb_q_pred"]["predictions"].to_numpy(), rtol=1e-5, atol=1e-5,
    )

    # ---- GP (4 kernels + normalize_y=True/False) ----
    for prefix in ("gp_rbf", "gp_m32"):
        res = gp_predict_std(m[prefix], _mat(X_GP_TEST))
        np.testing.assert_allclose(res["mean"].to_numpy(), m[f"{prefix}_mean"].to_numpy(), rtol=1e-6, atol=1e-6)
        np.testing.assert_allclose(res["std"].to_numpy(), m[f"{prefix}_std"].to_numpy(), rtol=1e-6, atol=1e-6)
    np.testing.assert_allclose(
        gp_predict(m["gp_rq"], _mat(X_GP_TEST)).to_numpy(), m["gp_rq_mean"].to_numpy(), rtol=1e-6, atol=1e-6,
    )
    np.testing.assert_allclose(
        gp_predict(m["gp_dot"], _mat(X_GP_TEST)).to_numpy(), m["gp_dot_mean"].to_numpy(), rtol=1e-6, atol=1e-6,
    )

    # ---- Scipy (cubic, linear, quadratic interp1d + KDE) ----
    for kind in ("cubic", "linear", "quad"):
        np.testing.assert_allclose(
            scipy_interpolate_1d_predict(m[f"interp_{kind}"], _vec_f(X_INTERP_TEST)).to_numpy(),
            m[f"interp_{kind}_y"].to_numpy(), rtol=1e-6, atol=1e-6,
        )
    np.testing.assert_allclose(
        scipy_kde_evaluate(m["kde"], _vec_f(X_KDE_TEST)).to_numpy(),
        m["kde_y"].to_numpy(), rtol=1e-6, atol=1e-6,
    )

    # ---- Sklearn scalers & encoders ----
    np.testing.assert_allclose(
        sklearn_standard_scaler_transform(m["std_scaler"], _mat(X_SC_TEST)).to_numpy(),
        m["std_out"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
    np.testing.assert_allclose(
        sklearn_min_max_scaler_transform(m["mm_scaler"], _mat(X_SC_TEST)).to_numpy(),
        m["mm_out"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
    np.testing.assert_allclose(
        sklearn_robust_scaler_transform(m["rob_scaler"], _mat(X_SC_TEST)).to_numpy(),
        m["rob_out"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
    le_enc = sklearn_label_encoder_transform(m["le"], _vec_i(X_LE_TEST)).to_numpy()
    assert list(le_enc) == list(m["le_enc"].to_numpy()) == [2, 0, 1]
    assert list(sklearn_label_encoder_inverse_transform(m["le"], _vec_i(le_enc.tolist())).to_numpy()) == X_LE_TEST
    np.testing.assert_allclose(
        sklearn_ordinal_encoder_transform(m["oe"], _mat(X_OE_TEST)).to_numpy(),
        m["oe_out"].to_numpy(), rtol=1e-10, atol=1e-10,
    )

    # ---- Sklearn GMM (all 4 covariance types) ----
    np.testing.assert_allclose(
        sklearn_gmm_predict_proba(m["gmm_full"], _mat(X_GMM_TEST)).to_numpy(),
        m["gmm_full_proba"].to_numpy(), rtol=1e-6, atol=1e-6,
    )
    np.testing.assert_allclose(
        sklearn_gmm_score_samples(m["gmm_full"], _mat(X_GMM_TEST)).to_numpy(),
        m["gmm_full_scores"].to_numpy(), rtol=1e-6, atol=1e-6,
    )
    assert abs(float(sklearn_gmm_bic(m["gmm_full"], _mat(X_GMM_TEST))) - float(m["gmm_full_bic"])) < 1e-6
    assert abs(float(sklearn_gmm_aic(m["gmm_full"], _mat(X_GMM_TEST))) - float(m["gmm_full_aic"])) < 1e-6
    for cov in ("tied", "diag", "sph"):
        np.testing.assert_allclose(
            sklearn_gmm_predict_proba(m[f"gmm_{cov}"], _mat(X_GMM_TEST)).to_numpy(),
            m[f"gmm_{cov}_proba"].to_numpy(), rtol=1e-6, atol=1e-6,
        )
        assert abs(float(sklearn_gmm_bic(m[f"gmm_{cov}"], _mat(X_GMM_TEST))) - float(m[f"gmm_{cov}_bic"])) < 1e-6

    # ---- Sklearn RegressorChain (GP, XGBoost, LightGBM) ----
    for base in ("gp", "xgb", "lgb"):
        np.testing.assert_allclose(
            sklearn_regressor_chain_predict(m[f"chain_{base}"], _mat(X_CH_TEST)).to_numpy(),
            m[f"chain_{base}_pred"].to_numpy(), rtol=1e-5, atol=1e-5,
        )

    # ---- PyMC (regression F=2 T=2 studentt, hierarchical, 2-layer multi-layer) ----
    pred_cfg = EastStruct({"layer": none, "n_samples": some(40)})
    np.testing.assert_allclose(
        pymc_predict(m["pymc_reg"], _mat(X_PMC_REG_TEST), pred_cfg).to_numpy(),
        m["pymc_reg_pred"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
    py_sum = pymc_posterior_summary(m["pymc_reg"])
    c_sum = m["pymc_reg_sum"]
    assert [str(s["parameter"]) for s in py_sum] == [str(s["parameter"]) for s in c_sum]
    assert [str(s["parameter"]) for s in py_sum] == ["beta", "intercept", "obs_nu", "obs_sigma"]
    for ps, cs in zip(py_sum, c_sum, strict=True):
        assert len(ps["estimates"]) == len(cs["estimates"])
        for pe, ce in zip(ps["estimates"], cs["estimates"], strict=True):
            for field in ("mean", "median", "sd", "ci_lower", "ci_upper"):
                assert abs(float(pe[field]) - float(ce[field])) < 1e-9
    py_ppc = pymc_posterior_predictive_check(m["pymc_reg"], _mat(X_PMC_REG_TEST), _mat(Y_PMC_REG_OBS))
    for pp, cp in zip(py_ppc, m["pymc_reg_ppc"], strict=True):
        assert str(pp["name"]) == str(cp["name"])
        for field in ("mae", "correlation", "coverage_95"):
            assert abs(float(pp[field]) - float(cp[field])) < 1e-9
    assert pymc_diagnostics(m["pymc_reg"])["n_divergences"] >= 0

    np.testing.assert_allclose(
        pymc_predict(m["pymc_hier"], _mat(X_PMC_HIER_TEST), pred_cfg).to_numpy(),
        m["pymc_hier_pred"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
    np.testing.assert_allclose(
        pymc_predict(
            m["pymc_ml"], _mat(X_PMC_ML_TEST), EastStruct({"layer": some("layer1"), "n_samples": some(40)})
        ).to_numpy(),
        m["pymc_ml_pred1"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
    np.testing.assert_allclose(
        pymc_predict(
            m["pymc_ml"], _mat(X_PMC_ML_TEST), EastStruct({"layer": some("layer2"), "n_samples": some(40)})
        ).to_numpy(),
        m["pymc_ml_pred2"].to_numpy(), rtol=1e-10, atol=1e-10,
    )
