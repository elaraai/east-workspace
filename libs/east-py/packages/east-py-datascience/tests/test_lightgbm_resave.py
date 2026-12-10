#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""LightGBM portable blob & legacy cloudpickle resave verification."""

from __future__ import annotations

import cloudpickle
import lightgbm as lgb
import numpy as np
import pytest
from east import none, some
from east.types.types import FloatType
from east.types.values import EastBlob, EastMatrix, EastStruct, EastVariant
from east_py_datascience.lightgbm._blob import LGBM_MAGIC, has_magic, is_legacy_pickle
from east_py_datascience.lightgbm.lightgbm_impl import (
    lightgbm_predict,
    lightgbm_predict_proba,
    lightgbm_resave,
)


def test_legacy_lightgbm_regressor_refused_then_resaved() -> None:
    X_np = np.array([[1.0, 2.0], [2.0, 3.0], [3.0, 4.0], [4.0, 5.0], [5.0, 6.0]], dtype=np.float64)
    y_np = np.array([3.0, 5.0, 7.0, 9.0, 11.0], dtype=np.float64)
    model = lgb.LGBMRegressor(n_estimators=20, min_child_samples=1, random_state=42, n_jobs=1, verbose=-1)
    model.fit(X_np, y_np)
    expected = model.predict(X_np)

    raw_pickle = cloudpickle.dumps(model)
    assert is_legacy_pickle(raw_pickle)
    legacy = EastVariant(
        "lightgbm_regressor",
        EastStruct({"data": EastBlob(raw_pickle), "n_features": 2}),
    )
    X = EastMatrix(FloatType, X_np)

    with pytest.raises(RuntimeError, match=r"^lightgbm_predict: .*lightgbm_resave"):
        lightgbm_predict(legacy, X)

    resaved = lightgbm_resave(legacy)
    assert has_magic(resaved.value["data"], LGBM_MAGIC)
    preds = lightgbm_predict(resaved, X).to_numpy()
    np.testing.assert_allclose(preds, expected, rtol=0, atol=1e-12)


def test_legacy_lightgbm_classifier_refused_then_resaved() -> None:
    X_np = np.array(
        [[0.0, 0.0], [0.5, 0.5], [1.0, 1.0], [10.0, 10.0], [10.5, 10.5], [11.0, 11.0]],
        dtype=np.float64,
    )
    y_np = np.array([10, 10, 10, 20, 20, 20], dtype=np.int64)
    model = lgb.LGBMClassifier(n_estimators=20, min_child_samples=1, random_state=42, n_jobs=1, verbose=-1)
    model.fit(X_np, y_np)
    expected = model.predict_proba(X_np)

    raw_pickle = cloudpickle.dumps(model)
    legacy = EastVariant(
        "lightgbm_classifier",
        EastStruct({"data": EastBlob(raw_pickle), "n_features": 2, "n_classes": 2}),
    )
    X = EastMatrix(FloatType, X_np)

    with pytest.raises(RuntimeError, match=r"^lightgbm_predict_proba: .*lightgbm_resave"):
        lightgbm_predict_proba(legacy, X)

    resaved = lightgbm_resave(legacy)
    assert has_magic(resaved.value["data"], LGBM_MAGIC)
    proba = lightgbm_predict_proba(resaved, X).to_numpy()
    np.testing.assert_allclose(proba, expected, rtol=0, atol=1e-12)
    _ = (none, some)
