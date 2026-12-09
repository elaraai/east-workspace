#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Writes test/fixtures/portable_interchange.json: model blobs trained on
east-py-datascience across LightGBM, GP, Scipy, Sklearn, and PyMC, the inputs
they are evaluated on, and what east-py-datascience answered.

Each family's TypeScript compliance spec bakes its section into the IR as
constants, so every runner (east-py-datascience and east-c-datascience) decodes
the exact bytes this runner wrote and must answer the same values.

Run it again whenever any portable blob format changes, with the
east-py-datascience environment active::

    cd libs/east-py && uv run --package elaraai-east-py-datascience \\
        python packages/east-py-datascience/tests/fixtures/make_portable_interchange.py
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

import numpy as np
from east import none, some, variant
from east.types.types import FloatType, IntegerType
from east.types.values import EastArray, EastMatrix, EastStruct, EastVector
from east_py_datascience.gp.gp_impl import gp_predict, gp_predict_std, gp_train
from east_py_datascience.lightgbm.lightgbm_impl import (
    lightgbm_predict,
    lightgbm_predict_class,
    lightgbm_predict_proba,
    lightgbm_train_classifier,
    lightgbm_train_regressor,
)
from east_py_datascience.pymc.pymc_impl import (
    pymc_diagnostics,
    pymc_posterior_samples,
    pymc_posterior_summary,
    pymc_predict,
    pymc_train_regression,
)
from east_py_datascience.scipy.scipy_impl import (
    scipy_interpolate_1d_fit,
    scipy_interpolate_1d_predict,
    scipy_kde_evaluate,
    scipy_kde_fit,
)
from east_py_datascience.sklearn.sklearn import (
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
)

OUT = Path(__file__).resolve().parents[2] / "test" / "fixtures" / "portable_interchange.json"


def mat(rows: list[list[float]]) -> EastMatrix:
    return EastMatrix(FloatType, np.array(rows, dtype=np.float64))


def vec_f(vals: list[float]) -> EastVector:
    return EastVector(FloatType, np.array(vals, dtype=np.float64))


def vec_i(vals: list[int]) -> EastVector:
    return EastVector(IntegerType, np.array(vals, dtype=np.int64))


def b64(blob) -> str:
    return base64.b64encode(bytes(blob)).decode("ascii")


def main() -> None:
    # ---- LightGBM ----
    X_lgb = mat([
        [1.0, 0.0], [2.0, 1.0], [3.0, 0.0], [4.0, 1.0],
        [5.0, 0.0], [6.0, 1.0], [7.0, 0.0], [8.0, 1.0],
        [9.0, 0.0], [10.0, 1.0], [11.0, 0.0], [12.0, 1.0],
    ])
    y_lgb = vec_f([3.0, 6.0, 7.0, 10.0, 11.0, 14.0, 15.0, 18.0, 19.0, 22.0, 23.0, 26.0])
    lgb_cfg = EastStruct({
        "n_estimators": some(15),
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
        "sample_weight": none,
        "categorical_features": none,
        "categorical_n": none,
        "scale_pos_weight": none,
    })
    lgb_reg = lightgbm_train_regressor(X_lgb, y_lgb, lgb_cfg)
    X_lgb_test = mat([[2.5, 0.0], [7.5, 1.0], [11.5, 0.0]])
    lgb_reg_pred = lightgbm_predict(lgb_reg, X_lgb_test).to_numpy().tolist()

    X_clf = mat([
        [0.0, 0.0], [0.4, 0.5], [0.8, 0.2], [1.0, 0.9],
        [10.0, 10.0], [10.4, 10.5], [10.8, 10.2], [11.0, 10.9],
        [20.0, 0.0], [20.4, 0.5], [20.8, 0.2], [21.0, 0.9],
    ])
    y_clf = vec_i([1, 1, 1, 1, 3, 3, 3, 3, 7, 7, 7, 7])
    lgb_clf = lightgbm_train_classifier(X_clf, y_clf, lgb_cfg)
    X_clf_test = mat([[0.2, 0.3], [10.3, 10.2], [20.5, 0.4]])
    lgb_clf_classes = lightgbm_predict_class(lgb_clf, X_clf_test).to_numpy().tolist()
    lgb_clf_proba = lightgbm_predict_proba(lgb_clf, X_clf_test).to_numpy().tolist()

    # ---- GP ----
    X_gp = mat([[0.0], [1.0], [2.0], [3.0], [4.0], [5.0]])
    y_gp = vec_f([0.0, 0.8415, 0.9093, 0.1411, -0.7568, -0.9589])
    gp_cfg = EastStruct({
        "kernel": some(variant("rbf", None)),
        "length_scale": some(1.0),
        "length_scale_bounds": none,
        "nu": none,
        "alpha": some(1e-4),
        "n_restarts_optimizer": some(2),
        "normalize_y": some(True),
        "random_state": some(42),
    })
    gp_model = gp_train(X_gp, y_gp, gp_cfg)
    X_gp_test = mat([[0.5], [2.5], [4.5]])
    gp_mean = gp_predict(gp_model, X_gp_test).to_numpy().tolist()
    gp_std_res = gp_predict_std(gp_model, X_gp_test)
    gp_std = gp_std_res["std"].to_numpy().tolist()

    # ---- Scipy (interp1d + KDE) ----
    interp_x = vec_f([0.0, 1.0, 2.0, 3.0, 4.0])
    interp_y = vec_f([0.0, 1.0, 4.0, 9.0, 16.0])
    interp_model = scipy_interpolate_1d_fit(
        interp_x, interp_y, EastStruct({"kind": some(variant("cubic", None))})
    )
    interp_q = vec_f([0.5, 1.5, 2.5, 3.5])
    interp_eval = scipy_interpolate_1d_predict(interp_model, interp_q).to_numpy().tolist()

    kde_data = vec_f([1.0, 1.2, 1.5, 1.8, 2.0, 2.1, 2.4, 2.8, 3.0, 3.2])
    kde_model = scipy_kde_fit(
        kde_data, EastStruct({"bandwidth": none, "bandwidth_scalar": none, "weights": none})
    )
    kde_q = vec_f([1.0, 2.0, 3.0])
    kde_eval = scipy_kde_evaluate(kde_model, kde_q).to_numpy().tolist()

    # ---- Sklearn (scalers, encoders, GMM, RegressorChain) ----
    X_sc = mat([[1.0, 10.0], [2.0, 20.0], [3.0, 30.0], [4.0, 40.0], [5.0, 50.0]])
    X_sc_test = mat([[1.5, 15.0], [4.5, 45.0]])
    std_sc = sklearn_standard_scaler_fit(X_sc)
    std_out = sklearn_standard_scaler_transform(std_sc, X_sc_test).to_numpy().tolist()
    mm_sc = sklearn_min_max_scaler_fit(X_sc)
    mm_out = sklearn_min_max_scaler_transform(mm_sc, X_sc_test).to_numpy().tolist()
    rob_sc = sklearn_robust_scaler_fit(X_sc)
    rob_out = sklearn_robust_scaler_transform(rob_sc, X_sc_test).to_numpy().tolist()

    le = sklearn_label_encoder_fit(vec_i([10, 30, 20, 10, 30]))
    le_enc = sklearn_label_encoder_transform(le, vec_i([30, 10, 20])).to_numpy().tolist()
    le_dec = sklearn_label_encoder_inverse_transform(le, vec_i(le_enc)).to_numpy().tolist()

    oe = sklearn_ordinal_encoder_fit(mat([[10.0, 100.0], [20.0, 200.0], [10.0, 200.0]]))
    oe_out = sklearn_ordinal_encoder_transform(oe, mat([[20.0, 100.0], [10.0, 200.0]])).to_numpy().tolist()

    X_gmm = mat([
        [0.0, 0.0], [0.2, -0.1], [-0.2, 0.1], [0.1, 0.2], [-0.1, -0.2], [0.3, 0.0],
        [5.0, 5.0], [5.2, 4.9], [4.8, 5.1], [5.1, 5.2], [4.9, 4.8], [5.3, 5.0],
    ])
    gmm = sklearn_gmm_fit(X_gmm, EastStruct({
        "n_components": some(2),
        "covariance_type": some(variant("full", None)),
        "max_iter": some(100),
        "n_init": some(3),
        "tol": some(1e-4),
        "reg_covar": some(1e-6),
        "random_state": some(42),
    }))
    X_gmm_test = mat([[0.05, 0.05], [5.05, 4.95]])
    gmm_proba = sklearn_gmm_predict_proba(gmm, X_gmm_test).to_numpy().tolist()
    gmm_scores = sklearn_gmm_score_samples(gmm, X_gmm_test).to_numpy().tolist()
    gmm_bic = float(sklearn_gmm_bic(gmm, X_gmm_test))
    gmm_aic = float(sklearn_gmm_aic(gmm, X_gmm_test))

    X_ch = mat([[1.0, 0.5], [2.0, 1.0], [3.0, 1.5], [4.0, 2.0], [5.0, 2.5], [6.0, 3.0]])
    Y_ch = mat([[2.0, 5.0], [4.0, 9.0], [6.0, 13.0], [8.0, 17.0], [10.0, 21.0], [12.0, 25.0]])
    chain = sklearn_regressor_chain_train(X_ch, Y_ch, EastStruct({
        "base_estimator": variant("gp", gp_cfg),
        "order": some(EastArray(IntegerType, [1, 0])),
        "random_state": some(42),
    }))
    X_ch_test = mat([[1.5, 0.75], [4.5, 2.25]])
    chain_pred = sklearn_regressor_chain_predict(chain, X_ch_test).to_numpy().tolist()

    # ---- PyMC ----
    X_pmc = mat([[1.0], [2.0], [3.0], [4.0], [5.0]])
    Y_pmc = mat([[3.0], [5.0], [7.0], [9.0], [11.0]])
    pmc = pymc_train_regression(X_pmc, Y_pmc, EastStruct({
        "prior": none,
        "likelihood": none,
        "include_intercept": some(True),
        "samples": some(80),
        "tune": some(60),
        "chains": some(2),
        "target_accept": none,
    }))
    pmc_pred = pymc_predict(pmc, X_pmc, EastStruct({"layer": none, "n_samples": some(40)})).to_numpy().tolist()
    pmc_sum = pymc_posterior_summary(pmc)
    pmc_diag = pymc_diagnostics(pmc)
    pmc_beta_samples = pymc_posterior_samples(pmc, "beta", 20).to_numpy().tolist()

    fixture = {
        "note": "Written by tests/fixtures/make_portable_interchange.py on east-py-datascience; "
                "every runner decodes these portable blobs and must answer the same values.",
        "lightgbm": {
            "regressor": {
                "data": b64(lgb_reg.value["data"]),
                "n_features": int(lgb_reg.value["n_features"]),
                "X": X_lgb_test.to_numpy().tolist(),
                "predictions": lgb_reg_pred,
            },
            "classifier": {
                "data": b64(lgb_clf.value["data"]),
                "n_features": int(lgb_clf.value["n_features"]),
                "n_classes": int(lgb_clf.value["n_classes"]),
                "X": X_clf_test.to_numpy().tolist(),
                "classes": lgb_clf_classes,
                "probabilities": lgb_clf_proba,
            },
        },
        "gp": {
            "data": b64(gp_model.value["data"]),
            "n_features": int(gp_model.value["n_features"]),
            "kernel_type": str(gp_model.value["kernel_type"]),
            "X": X_gp_test.to_numpy().tolist(),
            "mean": gp_mean,
            "std": gp_std,
        },
        "scipy": {
            "interp1d": {
                "data": b64(interp_model.value["data"]),
                "kind": interp_model.value["kind"].type,
                "x_query": interp_q.to_numpy().tolist(),
                "y_eval": interp_eval,
            },
            "kde": {
                "data": b64(kde_model.value["data"]),
                "bandwidth": float(kde_model.value["metadata"]["bandwidth"]),
                "data_min": float(kde_model.value["metadata"]["data_min"]),
                "data_max": float(kde_model.value["metadata"]["data_max"]),
                "x_query": kde_q.to_numpy().tolist(),
                "y_eval": kde_eval,
            },
        },
        "sklearn": {
            "X_sc_test": X_sc_test.to_numpy().tolist(),
            "standard_scaler": {
                "onnx": b64(std_sc.value["onnx"]),
                "n_features": int(std_sc.value["n_features"]),
                "out": std_out,
            },
            "min_max_scaler": {
                "onnx": b64(mm_sc.value["onnx"]),
                "n_features": int(mm_sc.value["n_features"]),
                "out": mm_out,
            },
            "robust_scaler": {
                "onnx": b64(rob_sc.value["onnx"]),
                "n_features": int(rob_sc.value["n_features"]),
                "out": rob_out,
            },
            "label_encoder": {
                "data": b64(le.value["data"]),
                "n_classes": int(le.value["n_classes"]),
                "input": [30, 10, 20],
                "encoded": le_enc,
                "decoded": le_dec,
            },
            "ordinal_encoder": {
                "data": b64(oe.value["data"]),
                "n_features": int(oe.value["n_features"]),
                "input": [[20.0, 100.0], [10.0, 200.0]],
                "out": oe_out,
            },
            "gmm": {
                "data": b64(gmm.value["data"]),
                "n_components": int(gmm.value["n_components"]),
                "n_features": int(gmm.value["n_features"]),
                "X": X_gmm_test.to_numpy().tolist(),
                "proba": gmm_proba,
                "scores": gmm_scores,
                "bic": gmm_bic,
                "aic": gmm_aic,
            },
            "regressor_chain": {
                "data": b64(chain.value["data"]),
                "n_features": int(chain.value["n_features"]),
                "n_targets": int(chain.value["n_targets"]),
                "base_estimator_type": str(chain.value["base_estimator_type"]),
                "X": X_ch_test.to_numpy().tolist(),
                "predictions": chain_pred,
            },
        },
        "pymc": {
            "data": b64(pmc.value["data"]),
            "n_features": int(pmc.value["n_features"]),
            "n_targets": int(pmc.value["n_targets"]),
            "include_intercept": bool(pmc.value["include_intercept"]),
            "X": X_pmc.to_numpy().tolist(),
            "predictions": pmc_pred,
            "summary": [
                {
                    "parameter": str(s["parameter"]),
                    "mean": float(s["estimates"][0]["mean"]),
                    "sd": float(s["estimates"][0]["sd"]),
                }
                for s in pmc_sum
            ],
            "n_divergences": int(pmc_diag["n_divergences"]),
            "beta_samples": pmc_beta_samples,
        },
    }

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(fixture, indent=1) + "\n")
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
