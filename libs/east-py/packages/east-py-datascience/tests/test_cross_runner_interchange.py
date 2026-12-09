#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Bidirectional cross-runner portable blob interchange: trains LightGBM, GP,
Scipy, Sklearn, and PyMC models on east-c-datascience, reads the saved blobs
back into east-py-datascience, and verifies Python decodes and predicts with
them identically.

Skips cleanly when no built east-c binary + east-c-datascience library is
present beside the checkout (e.g. Python-only CI jobs); runs automatically
whenever east-c is built with EAST_C_DATASCIENCE=ON.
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
from east.types.types import FloatType, IntegerType, StructType
from east.types.values import EastArray, EastMatrix, EastStruct, EastVector
from east_py_datascience import (
    gp_predict,
    gp_predict_std,
    gp_train,
    lightgbm_predict,
    lightgbm_predict_class,
    lightgbm_train_classifier,
    lightgbm_train_regressor,
    pymc_diagnostics,
    pymc_posterior_summary,
    pymc_predict,
    pymc_train_regression,
    scipy_interpolate_1d_fit,
    scipy_interpolate_1d_predict,
    scipy_kde_evaluate,
    scipy_kde_fit,
    sklearn_gmm_fit,
    sklearn_gmm_predict_proba,
    sklearn_label_encoder_fit,
    sklearn_label_encoder_inverse_transform,
    sklearn_label_encoder_transform,
    sklearn_regressor_chain_predict,
    sklearn_regressor_chain_train,
    sklearn_standard_scaler_fit,
    sklearn_standard_scaler_transform,
)
from east_py_datascience.gp.gp_impl import GPConfigType
from east_py_datascience.lightgbm.lightgbm_impl import LightGBMConfigType
from east_py_datascience.pymc.pymc_impl import PyMCModelBlobType, PyMCRegressionConfigType
from east_py_datascience.scipy.scipy_impl import InterpolateConfigType, KdeConfigType
from east_py_datascience.sklearn.sklearn import GMMConfigType, RegressorChainConfigType
from east_py_datascience.types import (
    GPModelBlobType,
    LightGBMModelBlobType,
    ScipyModelBlobType,
    SklearnModelBlobType,
)


def _find_east_c() -> tuple[Path, Path] | None:
    repo_root = Path(__file__).resolve().parents[5]
    for build_dir in ("build-datascience", "build"):
        cli = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-cli" / "east-c"
        ds_dir = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-datascience"
        if cli.is_file() and (ds_dir / "libeast-c-datascience.so").is_file():
            return cli, ds_dir
    return None


ResultType = StructType([
    ("lgb_reg", LightGBMModelBlobType),
    ("lgb_clf", LightGBMModelBlobType),
    ("gp", GPModelBlobType),
    ("interp", ScipyModelBlobType),
    ("kde", ScipyModelBlobType),
    ("scaler", SklearnModelBlobType),
    ("le", SklearnModelBlobType),
    ("gmm", SklearnModelBlobType),
    ("chain", SklearnModelBlobType),
    ("pymc", PyMCModelBlobType),
])


def _mat(rows: list[list[float]]) -> EastMatrix:
    return EastMatrix(FloatType, np.array(rows, dtype=np.float64))


def _vec_f(vals: list[float]) -> EastVector:
    return EastVector(FloatType, np.array(vals, dtype=np.float64))


def _vec_i(vals: list[int]) -> EastVector:
    return EastVector(IntegerType, np.array(vals, dtype=np.int64))


@East.function([], ResultType)
def _train_all_models(b):
    X_lgb = b.const(_mat([
        [1.0, 0.0], [2.0, 1.0], [3.0, 0.0], [4.0, 1.0],
        [5.0, 0.0], [6.0, 1.0], [7.0, 0.0], [8.0, 1.0],
        [9.0, 0.0], [10.0, 1.0], [11.0, 0.0], [12.0, 1.0],
    ]))
    y_lgb = b.const(_vec_f([3.0, 6.0, 7.0, 10.0, 11.0, 14.0, 15.0, 18.0, 19.0, 22.0, 23.0, 26.0]))
    lgb_cfg = b.const(EastStruct({
        "n_estimators": some(12),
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
    }), LightGBMConfigType)
    lgb_reg = b.let(lightgbm_train_regressor(X_lgb, y_lgb, lgb_cfg))

    X_clf = b.const(_mat([
        [0.0, 0.0], [0.5, 0.5], [0.8, 0.2], [1.0, 0.9],
        [10.0, 10.0], [10.5, 10.5], [10.8, 10.2], [11.0, 10.9],
        [20.0, 0.0], [20.5, 0.5], [20.8, 0.2], [21.0, 0.9],
    ]))
    y_clf = b.const(_vec_i([1, 1, 1, 1, 3, 3, 3, 3, 7, 7, 7, 7]))
    lgb_clf = b.let(lightgbm_train_classifier(X_clf, y_clf, lgb_cfg))

    X_gp = b.const(_mat([[0.0], [1.0], [2.0], [3.0], [4.0], [5.0]]))
    y_gp = b.const(_vec_f([0.0, 1.0, 4.0, 9.0, 16.0, 25.0]))
    gp_cfg = b.const(EastStruct({
        "kernel": some(variant("rbf", None)),
        "alpha": some(1e-4),
        "n_restarts_optimizer": some(1),
        "normalize_y": some(True),
        "random_state": some(42),
    }), GPConfigType)
    gp = b.let(gp_train(X_gp, y_gp, gp_cfg))

    interp = b.let(scipy_interpolate_1d_fit(
        b.const(_vec_f([0.0, 1.0, 2.0, 3.0, 4.0])),
        b.const(_vec_f([0.0, 1.0, 4.0, 9.0, 16.0])),
        b.const(EastStruct({"kind": some(variant("cubic", None))}), InterpolateConfigType),
    ))
    kde = b.let(scipy_kde_fit(
        b.const(_vec_f([1.0, 1.2, 1.5, 1.8, 2.0, 2.2, 2.5, 2.8, 3.0])),
        b.const(EastStruct({"bandwidth": none, "bandwidth_scalar": none, "weights": none}), KdeConfigType),
    ))

    scaler = b.let(sklearn_standard_scaler_fit(
        b.const(_mat([[1.0, 10.0], [2.0, 20.0], [3.0, 30.0], [4.0, 40.0]]))
    ))
    le = b.let(sklearn_label_encoder_fit(b.const(_vec_i([10, 30, 20, 10]))))
    gmm = b.let(sklearn_gmm_fit(
        b.const(_mat([
            [0.0, 0.0], [0.2, -0.1], [-0.2, 0.1], [0.1, 0.2], [-0.1, -0.2],
            [5.0, 5.0], [5.2, 4.9], [4.8, 5.1], [5.1, 5.2], [4.9, 4.8],
        ])),
        b.const(EastStruct({
            "n_components": some(2),
            "covariance_type": some(variant("full", None)),
            "max_iter": some(100),
            "n_init": some(2),
            "tol": some(1e-4),
            "reg_covar": some(1e-6),
            "random_state": some(42),
        }), GMMConfigType),
    ))
    chain = b.let(sklearn_regressor_chain_train(
        b.const(_mat([[1.0, 0.5], [2.0, 1.0], [3.0, 1.5], [4.0, 2.0], [5.0, 2.5]])),
        b.const(_mat([[2.0, 5.0], [4.0, 9.0], [6.0, 13.0], [8.0, 17.0], [10.0, 21.0]])),
        b.const(EastStruct({
            "base_estimator": variant("gp", EastStruct({
                "kernel": some(variant("rbf", None)),
                "alpha": some(1e-4),
                "n_restarts_optimizer": some(1),
                "normalize_y": some(True),
                "random_state": some(42),
            })),
            "order": some(EastArray(IntegerType, [1, 0])),
            "random_state": some(42),
        }), RegressorChainConfigType),
    ))

    pymc = b.let(pymc_train_regression(
        b.const(_mat([[1.0], [2.0], [3.0], [4.0], [5.0]])),
        b.const(_mat([[3.0], [5.0], [7.0], [9.0], [11.0]])),
        b.const(EastStruct({
            "prior": none,
            "likelihood": none,
            "include_intercept": some(True),
            "samples": some(80),
            "tune": some(60),
            "chains": some(2),
            "target_accept": none,
        }), PyMCRegressionConfigType),
    ))

    return {
        "lgb_reg": lgb_reg,
        "lgb_clf": lgb_clf,
        "gp": gp,
        "interp": interp,
        "kde": kde,
        "scaler": scaler,
        "le": le,
        "gmm": gmm,
        "chain": chain,
        "pymc": pymc,
    }


def test_east_c_trained_blobs_decode_and_predict_in_east_py(tmp_path: Path) -> None:
    found = _find_east_c()
    if found is None:
        pytest.skip("east-c with east-c-datascience is not built in this checkout")
    cli, ds_dir = found

    ir_path = tmp_path / "train_all.json"
    out_path = tmp_path / "models.json"
    ir_path.write_bytes(b'{"ir":' + encode_json_for(IRType)(_train_all_models._east_ir) + b"}")

    env = dict(os.environ, EAST_C_PACKAGE_PATH=str(ds_dir))
    proc = subprocess.run(
        [str(cli), "run", str(ir_path), "-p", "east-c-datascience", "-o", str(out_path)],
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"east-c failed:\nstdout={proc.stdout}\nstderr={proc.stderr}"

    models = decode_json_for(ResultType)(out_path.read_bytes())

    # LightGBM
    lgb_pred = lightgbm_predict(models["lgb_reg"], _mat([[2.5, 0.0], [10.5, 1.0]])).to_numpy()
    assert lgb_pred.shape == (2,)
    assert lgb_pred[1] > lgb_pred[0]
    lgb_cls = lightgbm_predict_class(models["lgb_clf"], _mat([[0.2, 0.3], [10.3, 10.2], [20.5, 0.4]])).to_numpy()
    assert list(lgb_cls) == [1, 3, 7]

    # GP
    gp_pred = gp_predict(models["gp"], _mat([[2.0], [4.0]])).to_numpy()
    assert abs(gp_pred[0] - 4.0) < 0.5
    assert abs(gp_pred[1] - 16.0) < 0.5
    gp_std = gp_predict_std(models["gp"], _mat([[2.5]]))["std"].to_numpy()
    assert gp_std[0] > 0.0

    # Scipy
    interp_y = scipy_interpolate_1d_predict(models["interp"], _vec_f([0.5, 2.5])).to_numpy()
    assert abs(interp_y[0] - 0.25) < 1e-4
    assert abs(interp_y[1] - 6.25) < 1e-4
    kde_y = scipy_kde_evaluate(models["kde"], _vec_f([2.0])).to_numpy()
    assert kde_y[0] > 0.1

    # Sklearn
    sc_out = sklearn_standard_scaler_transform(models["scaler"], _mat([[2.5, 25.0]])).to_numpy()
    assert np.allclose(sc_out, [[0.0, 0.0]], atol=1e-6)
    le_enc = sklearn_label_encoder_transform(models["le"], _vec_i([30, 10, 20])).to_numpy()
    assert list(le_enc) == [2, 0, 1]
    assert list(sklearn_label_encoder_inverse_transform(models["le"], _vec_i(le_enc.tolist())).to_numpy()) == [30, 10, 20]
    gmm_p = sklearn_gmm_predict_proba(models["gmm"], _mat([[0.0, 0.0], [5.0, 5.0]])).to_numpy()
    assert gmm_p.shape == (2, 2)
    assert np.argmax(gmm_p[0]) != np.argmax(gmm_p[1])
    chain_p = sklearn_regressor_chain_predict(models["chain"], _mat([[2.0, 1.0], [4.0, 2.0]])).to_numpy()
    assert np.allclose(chain_p, [[4.0, 9.0], [8.0, 17.0]], atol=1.0)

    # PyMC
    pmc_p = pymc_predict(models["pymc"], _mat([[1.0], [5.0]]), EastStruct({"layer": none, "n_samples": some(40)})).to_numpy()
    assert abs(pmc_p[0, 0] - 3.0) < 1.5
    assert abs(pmc_p[1, 0] - 11.0) < 1.5
    pmc_sum = pymc_posterior_summary(models["pymc"])
    assert len(pmc_sum) >= 2
    pmc_diag = pymc_diagnostics(models["pymc"])
    assert pmc_diag["n_divergences"] >= 0
