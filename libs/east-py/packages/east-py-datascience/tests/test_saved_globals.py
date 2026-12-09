#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Every model blob this package saves names only what ``SAVED_GLOBALS`` lists.

Every platform function that returns a blob is run on a small dataset, once
for each configuration that changes the classes its blob holds (each kernel,
distribution, activation, base model, conformal method, ...). Each blob is
walked with ``pickletools``: every module attribute it names (``GLOBAL``,
``INST``, and the ``STACK_GLOBAL`` pairs, followed through the memo) must be
in ``SAVED_GLOBALS`` or be one of the pairs the loader stands in for. A
missing pair fails with the lines to paste into ``_saved_globals.py``.

Each model then loads through the package's loader and predicts what the
same blob predicts loaded with cloudpickle, as every release before this one
loaded it.
"""

from __future__ import annotations

import ast
import functools
import importlib
import importlib.metadata
import pickletools
import sys
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import cloudpickle
import east_py_datascience
import numpy as np
import pytest
from east import coerce_to, equal_for, none, some, variant
from east.types.types import ArrayType, FloatType, IntegerType, StringType
from east.types.values import EastArray, EastBlob, EastMatrix, EastStruct, EastVariant, EastVector
from east_py_datascience import _common
from east_py_datascience._legacy_blobs import LEGACY_GLOBALS
from east_py_datascience._saved_globals import SAVED_BY_SOME_VERSIONS, SAVED_GLOBALS

PACKAGE_DIR = Path(east_py_datascience.__file__).parent

# ── Data ────────────────────────────────────────────────────────────────────


def _features(n: int = 40, d: int = 3, seed: int = 0) -> np.ndarray:
    return np.random.default_rng(seed).normal(size=(n, d))


X = _features()
Y = X @ np.array([1.0, -2.0, 0.5]) + 0.1 * np.random.default_rng(1).normal(size=40)
Y_POSITIVE = np.abs(Y) + 1.0
Y_CLASS = np.where(np.quantile(Y, 1 / 3) > Y, 1, np.where(np.quantile(Y, 2 / 3) > Y, 2, 5)).astype(np.int64)
# Column 0 holds category codes 0..3
X_CAT = X.copy()
X_CAT[:, 0] = np.arange(40) % 4


def M(a: np.ndarray) -> EastMatrix:  # noqa: N802
    return EastMatrix(FloatType, np.asarray(a, dtype=np.float64))


def V(a: Any) -> EastVector:  # noqa: N802
    return EastVector(FloatType, np.asarray(a, dtype=np.float64))


def VI(a: Any) -> EastVector:  # noqa: N802
    return EastVector(IntegerType, np.asarray(a, dtype=np.int64))


def config(struct_type: Any, **given: Any) -> EastStruct:
    """A value of the config ``struct_type``: the ``given`` fields, every other field ``none``."""
    names = [field["name"] for field in struct_type["value"]]
    unknown = set(given) - set(names)
    assert not unknown, f"not fields of the config: {sorted(unknown)}"
    return coerce_to({name: given.get(name, none) for name in names}, struct_type)


def cases_of(variant_type: Any) -> list[str]:
    """The case names of an East variant type, in order."""
    return [case["name"] for case in variant_type["value"]]


# ── Training every model ────────────────────────────────────────────────────
#
# Each entry trains one model and lists the predictions to compare: the
# platform function that blob is read by, and its arguments.

Prediction = tuple[Callable[..., Any], tuple[Any, ...]]
Trained = tuple[str, Any, list[Prediction]]
CASES: dict[str, Callable[[], Trained]] = {}


def case(label: str) -> Callable[[Callable[[], Trained]], Callable[[], Trained]]:
    def register(train: Callable[[], Trained]) -> Callable[[], Trained]:
        CASES[label] = train
        return train

    return register


def _xgboost_config(**given: Any) -> EastStruct:
    from east_py_datascience.types import XGBoostConfigType

    return config(XGBoostConfigType, n_estimators=some(5), max_depth=some(2), random_state=some(0), **given)


def _lightgbm_config() -> EastStruct:
    from east_py_datascience.types import LightGBMConfigType

    return config(LightGBMConfigType, n_estimators=some(5), min_child_samples=some(5), random_state=some(0))


def _xgboost_regressor(X_train: np.ndarray = X, **given: Any) -> EastVariant:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_train_regressor

    return xgboost_train_regressor(M(X_train), V(Y), _xgboost_config(**given))


_CATEGORICAL = {"categorical_features": some(VI([0])), "categorical_n": some(VI([4]))}


@case("xgboost_regressor")
def _() -> Trained:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_predict

    model = _xgboost_regressor()
    return "xgboost_train_regressor", model, [(xgboost_predict, (model, M(X[:5])))]


@case("xgboost_regressor_categorical")
def _() -> Trained:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_predict

    model = _xgboost_regressor(X_CAT, **_CATEGORICAL)
    return "xgboost_train_regressor", model, [(xgboost_predict, (model, M(X_CAT[:5])))]


@case("xgboost_regressor_categorical_inferred")
def _() -> Trained:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_predict

    model = _xgboost_regressor(X_CAT, categorical_features=some(VI([0])))
    return "xgboost_train_regressor", model, [(xgboost_predict, (model, M(X_CAT[:5])))]


def _xgboost_classifier() -> EastVariant:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_train_classifier

    return xgboost_train_classifier(M(X), VI(Y_CLASS), _xgboost_config())


@case("xgboost_classifier")
def _() -> Trained:
    from east_py_datascience.xgboost.xgboost_impl import (
        xgboost_predict_class,
        xgboost_predict_proba,
    )

    model = _xgboost_classifier()
    return "xgboost_train_classifier", model, [
        (xgboost_predict_class, (model, M(X[:5]))),
        (xgboost_predict_proba, (model, M(X[:5]))),
    ]


def _xgboost_quantile() -> EastVariant:
    from east_py_datascience.types import XGBoostQuantileConfigType
    from east_py_datascience.xgboost.xgboost_impl import xgboost_train_quantile

    cfg = config(
        XGBoostQuantileConfigType,
        quantiles=V([0.1, 0.5, 0.9]),
        n_estimators=some(5),
        max_depth=some(2),
        random_state=some(0),
    )
    return xgboost_train_quantile(M(X), V(Y), cfg)


@case("xgboost_quantile")
def _() -> Trained:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_predict_quantile

    model = _xgboost_quantile()
    return "xgboost_train_quantile", model, [(xgboost_predict_quantile, (model, M(X[:5])))]


def _lightgbm_regressor() -> EastVariant:
    from east_py_datascience.lightgbm.lightgbm_impl import lightgbm_train_regressor

    return lightgbm_train_regressor(M(X), V(Y), _lightgbm_config())


def _lightgbm_classifier() -> EastVariant:
    from east_py_datascience.lightgbm.lightgbm_impl import lightgbm_train_classifier

    return lightgbm_train_classifier(M(X), VI(Y_CLASS), _lightgbm_config())


@case("lightgbm_regressor")
def _() -> Trained:
    from east_py_datascience.lightgbm.lightgbm_impl import lightgbm_predict

    model = _lightgbm_regressor()
    return "lightgbm_train_regressor", model, [(lightgbm_predict, (model, M(X[:5])))]


@case("lightgbm_classifier")
def _() -> Trained:
    from east_py_datascience.lightgbm.lightgbm_impl import (
        lightgbm_predict_class,
        lightgbm_predict_proba,
    )

    model = _lightgbm_classifier()
    return "lightgbm_train_classifier", model, [
        (lightgbm_predict_class, (model, M(X[:5]))),
        (lightgbm_predict_proba, (model, M(X[:5]))),
    ]


def _ngboost(distribution: str) -> EastVariant:
    from east_py_datascience.ngboost.ngboost_impl import ngboost_train_regressor
    from east_py_datascience.types import NGBoostConfigType, NGBoostDistributionType

    cfg = config(
        NGBoostConfigType,
        n_estimators=some(10),
        random_state=some(0),
        distribution=some(variant(distribution, None, NGBoostDistributionType)),
    )
    return ngboost_train_regressor(M(X), V(Y_POSITIVE), cfg)


def _ngboost_case(distribution: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.ngboost.ngboost_impl import ngboost_predict, ngboost_predict_dist
        from east_py_datascience.types import NGBoostPredictConfigType

        model = _ngboost(distribution)
        return "ngboost_train_regressor", model, [
            (ngboost_predict, (model, M(X[:5]))),
            (ngboost_predict_dist, (model, M(X[:5]), config(NGBoostPredictConfigType))),
        ]

    return train


def _gp(kernel: str = "rbf") -> EastVariant:
    from east_py_datascience.gp.gp_impl import gp_train
    from east_py_datascience.types import GPConfigType, GPKernelType

    cfg = config(GPConfigType, kernel=some(variant(kernel, None, GPKernelType)), random_state=some(0))
    return gp_train(M(X[:15]), V(Y[:15]), cfg)


def _gp_case(kernel: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.gp.gp_impl import gp_predict_std

        model = _gp(kernel)
        return "gp_train", model, [(gp_predict_std, (model, M(X[:5])))]

    return train


def _torch(activation: str = "relu", output_activation: str | None = None) -> Any:
    from east_py_datascience.torch.torch_impl import torch_mlp_train, torch_mlp_train_multi
    from east_py_datascience.types import (
        TorchActivationType,
        TorchMLPConfigType,
        TorchOutputActivationType,
        TorchTrainConfigType,
    )

    mlp = config(
        TorchMLPConfigType,
        hidden_layers=[4],
        activation=some(variant(activation, None, TorchActivationType)),
        dropout=some(0.1),
        output_activation=(
            none if output_activation is None
            else some(variant(output_activation, None, TorchOutputActivationType))
        ),
    )
    train = config(TorchTrainConfigType, epochs=some(2), batch_size=some(16), random_state=some(0))
    if output_activation is None:
        return torch_mlp_train(M(X), V(Y), mlp, train)
    return torch_mlp_train_multi(M(X), M(np.stack([Y, -Y], axis=1)), mlp, train)


def _torch_case(activation: str, output_activation: str | None) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.torch.torch_impl import (
            torch_mlp_encode,
            torch_mlp_predict,
            torch_mlp_predict_multi,
        )

        result = _torch(activation, output_activation)
        model = result["model"]
        predict = torch_mlp_predict if output_activation is None else torch_mlp_predict_multi
        name = "torch_mlp_train" if output_activation is None else "torch_mlp_train_multi"
        return name, result, [(predict, (model, M(X[:5]))), (torch_mlp_encode, (model, M(X[:5]), 0))]

    return train


def _lightning_case(architecture: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.lightning.lightning_impl import lightning_predict, lightning_train
        from east_py_datascience.types import (
            LightningArchitectureType,
            LightningConfigType,
            LightningOutputType,
        )

        shape = (
            {"hidden_layers": [4]} if architecture == "mlp"
            else {"encoder_layers": [4], "latent_dim": 2, "decoder_layers": [4]}
        )
        cfg = config(
            LightningConfigType,
            architecture=variant(architecture, shape, LightningArchitectureType),
            output=variant("regression", None, LightningOutputType),
            max_epochs=some(2),
            batch_size=some(16),
            random_state=some(0),
        )
        targets = Y[:, None] if architecture == "mlp" else X
        result = lightning_train(M(X), M(targets), cfg, none, none, none)
        return "lightning_train", result, [(lightning_predict, (result["model"], M(X[:5]), none, none))]

    return train


def _mapie_regressor(base: str, method: str, X_data: np.ndarray = X, **given: Any) -> EastVariant:
    from east_py_datascience.mapie.mapie_impl import (
        BaseModelType,
        ConformalMethodType,
        MAPIEConfigType,
        mapie_train_conformal_regressor,
    )
    from east_py_datascience.mapie.mapie_impl import LightGBMConfigType as MapieLightGBMConfigType
    from east_py_datascience.mapie.mapie_impl import XGBoostConfigType as MapieXGBoostConfigType

    base_config = (
        config(MapieXGBoostConfigType, n_estimators=some(5), max_depth=some(2), **given) if base == "xgboost"
        else config(MapieLightGBMConfigType, n_estimators=some(5), min_child_samples=some(5))
    )
    cfg = config(
        MAPIEConfigType,
        base_model=variant(base, base_config, BaseModelType),
        method=some(variant(method, None, ConformalMethodType)),
        cv_folds=some(3),
        random_state=some(0),
    )
    return mapie_train_conformal_regressor(M(X_data[:30]), V(Y[:30]), M(X_data[30:]), V(Y[30:]), cfg)


def _mapie_classifier(base: str, method: str) -> EastVariant:
    from east_py_datascience.mapie.mapie_impl import (
        BaseClassifierType,
        ClassificationMethodType,
        MAPIEClassifierConfigType,
        mapie_train_conformal_classifier,
    )
    from east_py_datascience.mapie.mapie_impl import LightGBMConfigType as MapieLightGBMConfigType
    from east_py_datascience.mapie.mapie_impl import XGBoostConfigType as MapieXGBoostConfigType

    base_config = (
        config(MapieXGBoostConfigType, n_estimators=some(5), max_depth=some(2)) if base == "xgboost"
        else config(MapieLightGBMConfigType, n_estimators=some(5), min_child_samples=some(5))
    )
    cfg = config(
        MAPIEClassifierConfigType,
        base_model=variant(base, base_config, BaseClassifierType),
        method=some(variant(method, None, ClassificationMethodType)),
        random_state=some(0),
    )
    return mapie_train_conformal_classifier(M(X[:30]), VI(Y_CLASS[:30]), M(X[30:]), VI(Y_CLASS[30:]), cfg)


def _mapie_cqr() -> EastVariant:
    from east_py_datascience.mapie.mapie_impl import MAPIECQRConfigType, mapie_train_cqr
    from east_py_datascience.mapie.mapie_impl import XGBoostConfigType as MapieXGBoostConfigType

    cfg = config(
        MAPIECQRConfigType,
        xgboost_config=config(MapieXGBoostConfigType, n_estimators=some(5), max_depth=some(2)),
        random_state=some(0),
    )
    return mapie_train_cqr(M(X[:30]), V(Y[:30]), M(X[30:]), V(Y[30:]), cfg)


def _mapie_regressor_case(base: str, method: str, categorical: bool = False) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.mapie.mapie_impl import mapie_predict_interval

        X_data = X_CAT if categorical else X
        model = _mapie_regressor(base, method, X_data, **(_CATEGORICAL if categorical else {}))
        return "mapie_train_conformal_regressor", model, [(mapie_predict_interval, (model, M(X_data[:5])))]

    return train


def _mapie_classifier_case(base: str, method: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.mapie.mapie_impl import mapie_predict_set

        model = _mapie_classifier(base, method)
        return "mapie_train_conformal_classifier", model, [(mapie_predict_set, (model, M(X[:5])))]

    return train


@case("mapie_cqr")
def _() -> Trained:
    from east_py_datascience.mapie.mapie_impl import mapie_predict_interval

    model = _mapie_cqr()
    return "mapie_train_cqr", model, [(mapie_predict_interval, (model, M(X[:5])))]


def _scipy_interp_case(kind: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.scipy.scipy_impl import (
            scipy_interpolate_1d_fit,
            scipy_interpolate_1d_predict,
        )
        from east_py_datascience.types import InterpolateConfigType, InterpolationKindType

        x = np.linspace(0.0, 9.0, 10)
        cfg = config(InterpolateConfigType, kind=some(variant(kind, None, InterpolationKindType)))
        model = scipy_interpolate_1d_fit(V(x), V(np.sin(x)), cfg)
        return "scipy_interpolate_1d_fit", model, [(scipy_interpolate_1d_predict, (model, V([0.5, 4.25, 10.0])))]

    return train


def _scipy_kde_case(**given: Any) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.scipy.scipy_impl import scipy_kde_evaluate, scipy_kde_fit
        from east_py_datascience.types import KdeConfigType

        model = scipy_kde_fit(V(Y), config(KdeConfigType, **given))
        return "scipy_kde_fit", model, [(scipy_kde_evaluate, (model, V([-1.0, 0.0, 2.5])))]

    return train


@case("sklearn_label_encoder")
def _() -> Trained:
    from east_py_datascience.sklearn.sklearn import (
        sklearn_label_encoder_fit,
        sklearn_label_encoder_inverse_transform,
        sklearn_label_encoder_transform,
    )

    model = sklearn_label_encoder_fit(VI([3, 1, 3, 7, 1]))
    return "sklearn_label_encoder_fit", model, [
        (sklearn_label_encoder_transform, (model, VI([7, 1]))),
        (sklearn_label_encoder_inverse_transform, (model, VI([0, 2]))),
    ]


@case("sklearn_ordinal_encoder")
def _() -> Trained:
    from east_py_datascience.sklearn.sklearn import (
        sklearn_ordinal_encoder_fit,
        sklearn_ordinal_encoder_transform,
    )

    data = np.array([[0.0, 10.0], [1.0, 20.0], [2.0, 10.0], [1.0, 30.0]])
    model = sklearn_ordinal_encoder_fit(M(data))
    return "sklearn_ordinal_encoder_fit", model, [(sklearn_ordinal_encoder_transform, (model, M(data[:2])))]


def _gmm_case(covariance: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.sklearn.sklearn import (
            sklearn_gmm_fit,
            sklearn_gmm_predict_proba,
            sklearn_gmm_score_samples,
        )
        from east_py_datascience.types import GMMConfigType, GMMCovarianceType

        cfg = config(
            GMMConfigType,
            n_components=some(2),
            covariance_type=some(variant(covariance, None, GMMCovarianceType)),
            random_state=some(0),
        )
        model = sklearn_gmm_fit(M(X), cfg)
        return "sklearn_gmm_fit", model, [
            (sklearn_gmm_predict_proba, (model, M(X[:5]))),
            (sklearn_gmm_score_samples, (model, M(X[:5]))),
        ]

    return train


def _regressor_chain(base: str) -> EastVariant:
    from east_py_datascience.sklearn.sklearn import sklearn_regressor_chain_train
    from east_py_datascience.types import (
        GPConfigType,
        NGBoostConfigType,
        RegressorChainBaseConfigType,
        RegressorChainConfigType,
    )

    base_config = {
        "xgboost": lambda: _xgboost_config(),
        "lightgbm": lambda: _lightgbm_config(),
        "ngboost": lambda: config(NGBoostConfigType, n_estimators=some(10), random_state=some(0)),
        "gp": lambda: config(GPConfigType, random_state=some(0)),
    }[base]()
    cfg = config(
        RegressorChainConfigType,
        base_estimator=variant(base, base_config, RegressorChainBaseConfigType),
        random_state=some(0),
    )
    return sklearn_regressor_chain_train(M(X[:20]), M(np.stack([Y[:20], 2 * Y[:20]], axis=1)), cfg)


def _regressor_chain_case(base: str) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.sklearn.sklearn import sklearn_regressor_chain_predict

        model = _regressor_chain(base)
        return "sklearn_regressor_chain_train", model, [(sklearn_regressor_chain_predict, (model, M(X[:5])))]

    return train


def _pymc_predict_config() -> EastStruct:
    from east_py_datascience.pymc.pymc_impl import PyMCPredictConfigType

    return config(PyMCPredictConfigType, n_samples=some(5))


_MCMC = {"samples": some(10), "tune": some(10), "chains": some(1)}


@case("pymc_regression")
def _() -> Trained:
    from east_py_datascience.pymc.pymc_impl import (
        PyMCRegressionConfigType,
        pymc_predict,
        pymc_train_regression,
    )

    model = pymc_train_regression(M(X), M(Y[:, None]), config(PyMCRegressionConfigType, **_MCMC))
    return "pymc_train_regression", model, [(pymc_predict, (model, M(X[:5]), _pymc_predict_config()))]


@case("pymc_hierarchical")
def _() -> Trained:
    from east_py_datascience.pymc.pymc_impl import (
        PyMCHierarchicalConfigType,
        pymc_predict,
        pymc_train_hierarchical,
    )

    groups = VI(np.arange(40) % 2)
    model = pymc_train_hierarchical(M(X), M(Y[:, None]), groups, config(PyMCHierarchicalConfigType, **_MCMC))
    return "pymc_train_hierarchical", model, [(pymc_predict, (model, M(X[:5]), _pymc_predict_config()))]


def _pymc_multi_layer_case(n_features: int, n_targets: int) -> Callable[[], Trained]:
    """``n_features * n_targets`` past 10 000 takes the L1 fallback, below it MCMC."""

    def train() -> Trained:
        from east_py_datascience.pymc.pymc_impl import (
            PyMCLayerSpecType,
            PyMCMultiLayerConfigType,
            PyMCNamedDataType,
            pymc_predict,
            pymc_train_multi_layer,
        )

        inputs = _features(8, n_features, seed=2)
        outputs = inputs[:, :1] @ np.ones((1, n_targets))
        data = coerce_to(
            [{"name": "inputs", "data": M(inputs)}, {"name": "outputs", "data": M(outputs)}],
            ArrayType(PyMCNamedDataType),
        )
        layer = coerce_to(
            {"name": "layer", "input": "inputs", "output": "outputs", "parameter": "beta", "likelihood": none},
            PyMCLayerSpecType,
        )
        model = pymc_train_multi_layer(data, config(PyMCMultiLayerConfigType, layers=[layer], **_MCMC))
        return "pymc_train_multi_layer", model, [(pymc_predict, (model, M(inputs[:3]), _pymc_predict_config()))]

    return train


# ── SHAP explainers over the models above ───────────────────────────────────

_FEATURE_NAMES = EastArray(StringType, ["a", "b", "c"])


def _shap_values(explainer: EastVariant, X_explain: np.ndarray = X[:2]) -> list[Prediction]:
    from east_py_datascience.shap.shap_impl import shap_compute_values

    return [(shap_compute_values, (explainer, M(X_explain), _FEATURE_NAMES))]


def _tree_explainer_case(model: Callable[[], EastVariant], mode: str, X_data: np.ndarray = X) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.shap.shap_impl import shap_tree_explainer_create
        from east_py_datascience.types import TreeExplainerConfigType

        payload: dict[str, Any] = {"model": model()}
        if mode == "interventional":
            payload["background"] = M(X_data[:5])
        explainer = shap_tree_explainer_create(variant(mode, payload, TreeExplainerConfigType))
        return "shap_tree_explainer_create", explainer, _shap_values(explainer, X_data[:2])

    return train


def _kernel_explainer_case(model: Callable[[], EastVariant], X_data: np.ndarray = X) -> Callable[[], Trained]:
    def train() -> Trained:
        from east_py_datascience.shap.shap_impl import shap_kernel_explainer_create

        explainer = shap_kernel_explainer_create(model(), M(X_data[:5]))
        return "shap_kernel_explainer_create", explainer, _shap_values(explainer, X_data[:2])

    return train


def _interval_width() -> EastVariant:
    from east_py_datascience.mapie.mapie_impl import mapie_uncertainty_predictor_regressor

    return mapie_uncertainty_predictor_regressor(_mapie_regressor("xgboost", "split"))


def _set_size() -> EastVariant:
    from east_py_datascience.mapie.mapie_impl import mapie_uncertainty_predictor_classifier

    return mapie_uncertainty_predictor_classifier(_mapie_classifier("xgboost", "lac"))


def _gmm_model() -> EastVariant:
    return _gmm_case("full")()[1]


def _register_variant_cases() -> None:
    """The cases that run once per case of a config variant type."""
    from east_py_datascience.mapie.mapie_impl import ClassificationMethodType, ConformalMethodType
    from east_py_datascience.types import (
        GMMCovarianceType,
        GPKernelType,
        InterpolationKindType,
        KdeBandwidthMethodType,
        NGBoostDistributionType,
        RegressorChainBaseConfigType,
        TorchActivationType,
        TorchOutputActivationType,
    )

    for distribution in cases_of(NGBoostDistributionType):
        CASES[f"ngboost_{distribution}"] = _ngboost_case(distribution)
    for kernel in cases_of(GPKernelType):
        CASES[f"gp_{kernel}"] = _gp_case(kernel)
    for activation in cases_of(TorchActivationType):
        CASES[f"torch_{activation}"] = _torch_case(activation, None)
    for output_activation in cases_of(TorchOutputActivationType):
        CASES[f"torch_multi_{output_activation}"] = _torch_case("relu", output_activation)
    for architecture in ("mlp", "autoencoder"):
        CASES[f"lightning_{architecture}"] = _lightning_case(architecture)
    for base in ("xgboost", "lightgbm"):
        for method in cases_of(ConformalMethodType):
            CASES[f"mapie_{base}_{method}"] = _mapie_regressor_case(base, method)
        for method in cases_of(ClassificationMethodType):
            CASES[f"mapie_classifier_{base}_{method}"] = _mapie_classifier_case(base, method)
    for method in cases_of(ConformalMethodType):
        CASES[f"mapie_xgboost_{method}_categorical"] = _mapie_regressor_case("xgboost", method, categorical=True)
    for kind in cases_of(InterpolationKindType):
        CASES[f"scipy_interp_{kind}"] = _scipy_interp_case(kind)
    CASES["scipy_kde_default"] = _scipy_kde_case()
    for method in cases_of(KdeBandwidthMethodType):
        CASES[f"scipy_kde_{method}"] = _scipy_kde_case(
            bandwidth=some(variant(method, None, KdeBandwidthMethodType))
        )
    CASES["scipy_kde_scalar_weighted"] = _scipy_kde_case(bandwidth_scalar=some(0.4), weights=some(V(np.ones(40))))
    for covariance in cases_of(GMMCovarianceType):
        CASES[f"sklearn_gmm_{covariance}"] = _gmm_case(covariance)
    for base in cases_of(RegressorChainBaseConfigType):
        CASES[f"sklearn_regressor_chain_{base}"] = _regressor_chain_case(base)
    CASES["pymc_multi_layer_mcmc"] = _pymc_multi_layer_case(3, 2)
    CASES["pymc_multi_layer_l1_fallback"] = _pymc_multi_layer_case(101, 100)

    # A TreeExplainer over mapie_cross and a KernelExplainer over a bare
    # LightGBM model fail to be created whatever the loader (no estimator to
    # extract; shap sets LightGBM's read-only feature_names_in_): left out.
    tree_models: dict[str, Callable[[], EastVariant]] = {
        "xgboost_regressor": _xgboost_regressor,
        "xgboost_classifier": _xgboost_classifier,
        "xgboost_quantile": _xgboost_quantile,
        "mapie_split": lambda: _mapie_regressor("xgboost", "split"),
        "mapie_classifier": lambda: _mapie_classifier("xgboost", "lac"),
    }
    for name, model in tree_models.items():
        CASES[f"shap_tree_path_dependent_{name}"] = _tree_explainer_case(model, "path_dependent")
    CASES["shap_tree_interventional_xgboost_regressor"] = _tree_explainer_case(_xgboost_regressor, "interventional")
    CASES["shap_tree_interventional_xgboost_categorical"] = _tree_explainer_case(
        lambda: _xgboost_regressor(X_CAT, **_CATEGORICAL), "interventional", X_CAT
    )
    kernel_models: dict[str, Callable[[], EastVariant]] = {
        "xgboost_regressor": _xgboost_regressor,
        "ngboost": lambda: _ngboost("normal"),
        "gp": _gp,
        "torch_mlp": lambda: _torch()["model"],
        "gaussian_mixture": _gmm_model,
        "regressor_chain": lambda: _regressor_chain("xgboost"),
        "mapie_split": lambda: _mapie_regressor("xgboost", "split"),
        "mapie_cross": lambda: _mapie_regressor("lightgbm", "cross"),
        "mapie_cqr": _mapie_cqr,
        "mapie_classifier": lambda: _mapie_classifier("lightgbm", "aps"),
        "mapie_interval_width": _interval_width,
        "mapie_set_size": _set_size,
    }
    for name, model in kernel_models.items():
        CASES[f"shap_kernel_{name}"] = _kernel_explainer_case(model)
    CASES["shap_kernel_mapie_split_categorical"] = _kernel_explainer_case(
        lambda: _mapie_regressor("xgboost", "split", X_CAT, **_CATEGORICAL), X_CAT
    )


_register_variant_cases()


@functools.cache
def trained(label: str) -> Trained:
    return CASES[label]()


@pytest.fixture(autouse=True)
def _lightning_on_cpu(monkeypatch: pytest.MonkeyPatch) -> None:
    """Lightning trains on the CPU, as CI's runners do."""
    monkeypatch.setenv("EAST_LIGHTNING_ACCELERATOR", "cpu")


# ── Walking a blob ──────────────────────────────────────────────────────────

_STRING_OPS = {
    "STRING", "BINSTRING", "SHORT_BINSTRING",
    "UNICODE", "BINUNICODE", "SHORT_BINUNICODE", "BINUNICODE8",
}


def globals_named(blob: bytes) -> set[tuple[str, str]]:
    """Every ``(module, name)`` a pickle names.

    ``GLOBAL`` and ``INST`` carry the pair; ``STACK_GLOBAL`` takes it from the
    two strings on the stack, which the walk follows through the memo (a name
    saved once is fetched by ``BINGET`` after). Each opcode's ``stack_before``
    and ``stack_after`` keep the simulated stack in step; anything that is not
    a string or a global is a placeholder. A reduce callable is always one of
    these globals, or an object rebuilt from them.
    """
    found: set[tuple[str, str]] = set()
    stack: list[Any] = []
    marks: list[int] = []
    memo: dict[int, Any] = {}
    for op, arg, pos in pickletools.genops(blob):
        name = op.name
        if name.startswith("EXT"):
            raise AssertionError(f"opcode {name} at {pos} names a global through the extension registry")
        if name in ("GLOBAL", "INST"):
            module, attr = arg.split(" ", 1)
            found.add((module, attr))
        if name == "STACK_GLOBAL":
            attr, module = stack.pop(), stack.pop()
            if not (isinstance(module, str) and isinstance(attr, str)):
                raise AssertionError(f"STACK_GLOBAL at {pos}: the module and name are not strings")
            found.add((module, attr))
            stack.append(("global", module, attr))
            continue
        if name == "MEMOIZE":
            memo[len(memo)] = stack[-1]
            continue
        if name in ("PUT", "BINPUT", "LONG_BINPUT"):
            memo[arg] = stack[-1]
            continue
        if name in ("GET", "BINGET", "LONG_BINGET"):
            stack.append(memo[arg])
            continue
        if name == "MARK":
            marks.append(len(stack))
            continue
        before = op.stack_before
        if pickletools.markobject in before:
            below_mark = before.index(pickletools.markobject)
            del stack[marks.pop():]
            if below_mark:
                del stack[-below_mark:]
        elif before:
            del stack[-len(before):]
        pushed = arg if name in _STRING_OPS else ("global", *arg.split(" ", 1)) if name == "GLOBAL" else None
        stack.extend(pushed for _ in op.stack_after)
    return found


def blobs_in(value: Any) -> Iterator[bytes]:
    """Every ``Blob`` inside an East value: a model's blob is a field of its variant's struct."""
    if isinstance(value, EastBlob):
        yield bytes(value)
    elif isinstance(value, EastVariant):
        yield from blobs_in(value.value)
    elif isinstance(value, EastStruct):
        for field in value:
            yield from blobs_in(value[field])
    elif isinstance(value, EastArray):
        for element in value:
            yield from blobs_in(element)


@pytest.mark.parametrize("label", sorted(CASES))
def test_blob_names_only_saved_globals(label: str) -> None:
    """Every module attribute the blob names is one the loader rebuilds, and none rebuilds code."""
    _, output, _ = trained(label)
    blobs = list(blobs_in(output))
    assert blobs, f"{label}: the result holds no blob"
    named = set().union(*(globals_named(blob) for blob in blobs))
    # The stand-ins for functions earlier releases saved by value: a blob saved
    # now names none of them, so it holds no code
    by_value = sorted(named & set(LEGACY_GLOBALS))
    assert not by_value, f"{label}: the blob holds a function's code ({by_value}); save a named object instead"
    missing = sorted(pair for pair in named if pair not in SAVED_GLOBALS and pair not in _common._replaced_globals())
    assert not missing, (
        f"{label}: the blob names module attributes SAVED_GLOBALS does not list. "
        "Add these lines to _saved_globals.py:\n"
        + "\n".join(f'    ("{module}", "{attr}"),' for module, attr in missing)
    )


def _load_as_before(blob: Any) -> Any:
    return cloudpickle.loads(bytes(blob))


@pytest.mark.parametrize("label", sorted(CASES))
def test_blob_round_trips(label: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """The model loads through the package's loader and predicts what cloudpickle's load predicts."""
    _, _, predictions = trained(label)
    for predict, args in predictions:
        restored = predict(*args)
        with monkeypatch.context() as m:
            for module_name, module in list(sys.modules.items()):
                if module_name.startswith("east_py_datascience") and getattr(module, "deserialize", None) is _common.deserialize:
                    m.setattr(module, "deserialize", _load_as_before)
            before = predict(*args)
        output = predict.east_platform_function["output"]
        assert equal_for(output)(restored, before), f"{label}: {predict.__name__} differs from cloudpickle's load"


# ── Every blob producer is trained ──────────────────────────────────────────

_SAVERS = {"serialize", "serialize_model"}


def _called_names(function: ast.AST) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(function):
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name):
                names.add(node.func.id)
            elif isinstance(node.func, ast.Attribute):
                names.add(node.func.attr)
    return names


def _platform_name(function: ast.FunctionDef) -> str | None:
    for decorator in function.decorator_list:
        if isinstance(decorator, ast.Call) and getattr(decorator.func, "id", None) == "platform_function":
            for keyword in decorator.keywords:
                if keyword.arg == "name" and isinstance(keyword.value, ast.Constant):
                    return str(keyword.value.value)
            return function.name
    return None


def blob_producers() -> set[str]:
    """The platform functions whose body, or a function of their module it calls, saves a blob."""
    producers: set[str] = set()
    for path in PACKAGE_DIR.rglob("*.py"):
        functions = {
            node.name: node for node in ast.parse(path.read_text()).body if isinstance(node, ast.FunctionDef)
        }
        calls = {name: _called_names(node) for name, node in functions.items()}
        saving = {name for name, called in calls.items() if called & _SAVERS}
        while True:
            more = {name for name, called in calls.items() if called & saving} - saving
            if not more:
                break
            saving |= more
        producers |= {
            platform for name in saving if (platform := _platform_name(functions[name])) is not None
        }
    return producers


def test_every_blob_producer_is_trained() -> None:
    """The cases train every registered platform function that saves a blob."""
    covered = {trained(label)[0] for label in CASES}
    assert covered == blob_producers()


# ── The set itself ──────────────────────────────────────────────────────────

_NO_MODULES = ("os", "posix", "nt", "subprocess", "sys", "importlib", "runpy", "shutil", "socket", "ctypes",
               "pickle", "_pickle", "cloudpickle", "numba.cloudpickle", "numba.core.serialize", "marshal", "io")
_NO_PAIRS = {
    ("types", "CodeType"),
    ("types", "FunctionType"),
    ("builtins", "eval"),
    ("builtins", "exec"),
    ("builtins", "compile"),
    ("builtins", "getattr"),
    ("builtins", "setattr"),
    ("builtins", "open"),
    ("builtins", "__import__"),
    ("torch.storage", "_load_from_bytes"),
}


def test_saved_globals_build_no_code() -> None:
    """The set names nothing that builds code or reaches the interpreter, files, processes or the network."""
    reached = sorted(
        (module, name) for module, name in SAVED_GLOBALS
        if (module, name) in _NO_PAIRS
        or any(module == banned or module.startswith(banned + ".") for banned in _NO_MODULES)
    )
    assert not reached


def _resolve(module: str, name: str) -> Any:
    """What an unrestricted unpickler resolves ``(module, name)`` to (a dotted name walked)."""
    return functools.reduce(getattr, name.split("."), importlib.import_module(module))


def test_replaced_globals_never_resolve_to_themselves() -> None:
    """A pair the loader stands in for never yields the module attribute it names."""
    for (module, name), replacement in _common._replaced_globals().items():
        try:
            original = _resolve(module, name)
        except (ImportError, AttributeError):
            continue
        assert replacement is not original, f"{module}.{name} resolves to itself"


#: Modules one object is named under in two supported releases of its library:
#: (the earlier release's module, the locked release's).
_TWIN_MODULES = (
    ("numpy.core.multiarray", "numpy._core.multiarray"),
    ("numpy.core.numeric", "numpy._core.numeric"),
    ("sklearn._loss._loss", "_loss"),
)


def _saved_here(pair: tuple[str, str]) -> bool:
    """Whether the installed libraries save ``pair``: every pair but one only other pinned versions save."""
    saved_by = SAVED_BY_SOME_VERSIONS.get(pair)
    return saved_by is None or importlib.metadata.version(saved_by[0]) in saved_by[1]


def test_saved_globals_resolve() -> None:
    """Every pair the installed libraries save names an attribute that exists, and a twin module's the same object.

    A pair only other pinned versions of its library save (``SAVED_BY_SOME_VERSIONS``)
    is resolved where one of those versions is installed.
    """
    pending = sorted(pair for pair in SAVED_GLOBALS if _saved_here(pair))
    resolved: dict[tuple[str, str], Any] = {}
    # A pair may need another's import first (sklearn registers its ``_loss``
    # module as it imports): resolve until nothing more resolves
    while pending:
        failed = []
        for pair in pending:
            try:
                resolved[pair] = _resolve(*pair)
            except (ImportError, AttributeError):
                failed.append(pair)
        if len(failed) == len(pending):
            break
        pending = failed
    assert not pending, f"pairs that name nothing: {pending}"
    for earlier, locked in _TWIN_MODULES:
        names = {name for module, name in SAVED_GLOBALS if module == earlier}
        assert names, f"no pair names {earlier}"
        assert names == {name for module, name in SAVED_GLOBALS if module == locked}, f"{earlier} and {locked} differ"
        for name in names:
            assert resolved[(earlier, name)] is resolved[(locked, name)], f"{earlier}.{name} is not {locked}.{name}"
