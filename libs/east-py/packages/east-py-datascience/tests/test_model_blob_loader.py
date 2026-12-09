#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The model-blob loader refuses what the package does not save, and reads what earlier releases saved.

A blob that names a callable outside ``SAVED_GLOBALS`` is refused before the
callable is reached; a truncated or non-pickle blob fails as it always has.
Blobs an earlier release saved with a function's code in them (a SHAP
KernelExplainer's predict closure, as each release since 1.0.1 defined it; a
TreeExplainer's compiled link; a KDE's explicit bandwidth) load as the named
objects this release saves instead, and explain and evaluate exactly as
cloudpickle's load of the same blob does. One that no release since loads
with cloudpickle stays refused.
"""

from __future__ import annotations

import importlib
import os
import pickle
import sys
import time
import types
from typing import Any

import cloudpickle
import numpy as np
import pytest
from east import equal_for
from east.types.values import EastBlob, EastStruct, EastVariant
from east_py_datascience._common import deserialize, quiet_warnings
from east_py_datascience._legacy_blobs import LegacyFunction

from tests.test_saved_globals import (
    _CATEGORICAL,
    _FEATURE_NAMES,
    X_CAT,
    M,
    V,
    X,
    Y,
    _gp,
    _mapie_classifier,
    _mapie_regressor,
    _ngboost,
    _regressor_chain,
    _torch,
    _xgboost_regressor,
    globals_named,
)

# ── Refusal ─────────────────────────────────────────────────────────────────

#: What :func:`record_call` was called with: a blob's load that reached it.
CALLS: list[str] = []


def record_call(what: str) -> str:
    """A reduce target with a visible side effect."""
    CALLS.append(what)
    return what


class CallsOnLoad:
    """An object whose pickle calls ``target(*args)`` when it is loaded."""

    def __init__(self, target: Any, args: tuple[Any, ...]) -> None:
        self.target = target
        self.args = args

    def __reduce__(self) -> tuple[Any, tuple[Any, ...]]:
        return self.target, self.args


@pytest.fixture(autouse=True)
def _no_calls() -> None:
    CALLS.clear()


def _refusal(module: str, name: str) -> str:
    """The refusal naming ``module.name``: the attribute, then the advice for an earlier release's blob."""
    return (
        rf"^this model blob names {module}\.{name}, which east-py-datascience does not save "
        r"\(if it is a model saved by an earlier release of east-py-datascience, whose libraries "
        r"this one cannot read, train it again with this release\)$"
    )


def test_refuses_a_callable_it_does_not_save_without_calling_it() -> None:
    blob = pickle.dumps(CallsOnLoad(record_call, ("loaded",)))
    # The plain loader calls it: the assertion below is about something real
    assert pickle.loads(blob) == "loaded"
    assert CALLS == ["loaded"]
    CALLS.clear()

    with pytest.raises(RuntimeError, match=_refusal(__name__, "record_call")):
        deserialize(EastBlob(blob))
    assert CALLS == []


def test_refuses_a_standard_library_function() -> None:
    blob = pickle.dumps(CallsOnLoad(os.getcwd, ()))
    with pytest.raises(RuntimeError, match=_refusal(os.getcwd.__module__, "getcwd")):
        deserialize(EastBlob(blob))

    started = time.monotonic()
    with pytest.raises(RuntimeError, match=_refusal("time", "sleep")):
        deserialize(EastBlob(pickle.dumps(CallsOnLoad(time.sleep, (60,)))))
    assert time.monotonic() - started < 30


def test_refuses_a_built_in_type_that_builds_code() -> None:
    from cloudpickle.cloudpickle import _builtin_type

    blob = pickle.dumps(CallsOnLoad(_builtin_type, ("FunctionType",)))
    with pytest.raises(RuntimeError, match=_refusal("types", "FunctionType")):
        deserialize(EastBlob(blob))


def test_refuses_a_function_saved_by_value() -> None:
    def closure() -> str:
        return record_call("closure")

    blob = cloudpickle.dumps(closure)
    assert ("cloudpickle.cloudpickle", "_make_function") in globals_named(blob)
    with pytest.raises(RuntimeError, match=_refusal(__name__, "test_refuses_a_function_saved_by_value.<locals>.closure")):
        deserialize(EastBlob(blob))
    assert CALLS == []


def test_refuses_a_known_function_name_with_other_free_variables() -> None:
    """A by-value function is rebuilt only when its module, name and free variables all match."""
    namespace: dict[str, Any] = {"__name__": "east_py_datascience.shap.shap_impl"}
    exec(  # noqa: S102 - the test builds the function an altered blob would carry
        compile(
            "def _get_predict_fn(x):\n    def predict_point(X):\n        return x\n    return predict_point\n",
            "<altered>",
            "exec",
        ),
        namespace,
    )
    blob = cloudpickle.dumps(namespace["_get_predict_fn"](1))
    with pytest.raises(
        RuntimeError,
        match=_refusal("east_py_datascience.shap.shap_impl", r"_get_predict_fn\.<locals>\.predict_point"),
    ):
        deserialize(EastBlob(blob))


def test_refuses_a_known_lambda_whose_code_uses_other_names() -> None:
    """Where one name and set of free variables was more than one function, the names its code uses choose."""
    namespace: dict[str, Any] = {"__name__": "east_py_datascience.shap.shap_impl"}
    exec(  # noqa: S102 - the test builds the function an altered blob would carry
        compile("def _get_predict_fn(model):\n    return lambda X: model.transform(X)\n", "<altered>", "exec"),
        namespace,
    )
    blob = cloudpickle.dumps(namespace["_get_predict_fn"](1))
    with pytest.raises(
        RuntimeError,
        match=_refusal("east_py_datascience.shap.shap_impl", r"_get_predict_fn\.<locals>\.<lambda>"),
    ):
        deserialize(EastBlob(blob))


def test_refuses_tensor_storage_that_is_not_plain_weights() -> None:
    from torch.storage import _load_from_bytes

    nested = pickle.dumps(CallsOnLoad(record_call, ("nested",)))
    blob = pickle.dumps(CallsOnLoad(_load_from_bytes, (nested,)))
    # torch's own reader loads the nested bytes in full and calls it
    with pytest.raises(Exception):  # noqa: B017 - torch then rejects the bytes as a file
        pickle.loads(blob)
    assert CALLS == ["nested"]
    CALLS.clear()

    with pytest.raises(RuntimeError, match="tensor storage that does not load as plain weights"):
        deserialize(EastBlob(blob))
    assert CALLS == []


def _label_encoder_blob() -> bytes:
    from east.types.types import IntegerType
    from east.types.values import EastVector
    from east_py_datascience.sklearn.sklearn import sklearn_label_encoder_fit

    model = sklearn_label_encoder_fit(EastVector(IntegerType, np.array([3, 1, 3, 7], dtype=np.int64)))
    return bytes(model.value["data"])


_EARLIER_RELEASE = r"^this model was saved by an earlier release of east-py-datascience"


def test_a_truncated_blob_fails_as_before() -> None:
    blob = _label_encoder_blob()
    assert list(deserialize(EastBlob(blob)).classes_) == [1, 3, 7]
    for truncated in (blob[: len(blob) // 2], blob[:-1], blob[:10]):
        with pytest.raises(RuntimeError, match=_EARLIER_RELEASE):
            deserialize(EastBlob(truncated))


def test_a_blob_that_is_not_a_pickle_fails_as_before() -> None:
    for data in (b"not a pickle at all", b'{"model": 1}'):
        with pytest.raises(RuntimeError, match=_EARLIER_RELEASE):
            deserialize(EastBlob(data))


# ── Blobs an earlier release saved ──────────────────────────────────────────

# shap_impl's predict closures as the release before this one defined them,
# verbatim. Built in a namespace named after that module, cloudpickle saves
# them exactly as that release's ``serialize`` did.
_EARLIER_SHAP_IMPL = '''
def _margin_fn(model, categorical_features, categorical_n, function_name: str):
    """The ``X -> raw margin`` callable of an XGBoost model: the output TreeExplainer explains."""

    def margin(X):
        with quiet_warnings():
            return model.predict(
                _encoded(X, categorical_features, categorical_n, function_name), output_margin=True
            )

    return margin


def _get_predict_fn(model, model_type: str, categorical_features=None, categorical_n=None):
    """The ``X -> prediction`` callable KernelExplainer perturbs, for a model type."""

    def prepared(X):
        return _encoded(X, categorical_features, categorical_n, "shap_kernel_explainer")

    if model_type == "torch_mlp":
        import torch

        def predict_torch(X):
            model.eval()
            with torch.no_grad():
                output = model(torch.tensor(X, dtype=torch.float32)).numpy()
            return output.flatten() if output.shape[1] == 1 else output

        return predict_torch
    if model_type == "regressor_chain":
        # Multi-target: explain the first target
        def predict_first_target(X):
            pred = model.predict(X)
            return pred[:, 0] if pred.ndim > 1 else pred

        return predict_first_target
    if model_type in ("mapie_split", "mapie_cross", "mapie_cqr"):

        def predict_point(X):
            with quiet_warnings():
                y_pred, _ = model.predict_interval(prepared(X))
            return y_pred

        return predict_point
    if model_type == "mapie_classifier":

        def predict_proba(X):
            X_pred = prepared(X)
            with quiet_warnings():
                if hasattr(model, "estimator") and hasattr(model.estimator, "predict_proba"):
                    return model.estimator.predict_proba(X_pred)
                y_pred, _ = model.predict_set(X_pred)
                return y_pred

        return predict_proba
    if model_type == "mapie_interval_width":

        def predict_width(X):
            with quiet_warnings():
                _, y_intervals = model.predict_interval(prepared(X))
            return y_intervals[:, 1, 0] - y_intervals[:, 0, 0]

        return predict_width
    if model_type == "mapie_set_size":

        def predict_set_size(X):
            with quiet_warnings():
                _, y_sets = model.predict_set(prepared(X))
            return y_sets[:, :, 0].sum(axis=1).astype(float)

        return predict_set_size
    # Tree models, NGBoost and GP: the point prediction
    return model.predict
'''


def _shap_impl() -> types.ModuleType:
    """The module, not the platform list the shap package exports under its name."""
    return importlib.import_module("east_py_datascience.shap.shap_impl")


def _shap_impl_as(source: str, **names: Any) -> types.SimpleNamespace:
    """``source`` built in a namespace named after shap_impl, with ``names`` as its module globals."""
    shap_impl = _shap_impl()
    namespace: dict[str, Any] = {"__name__": shap_impl.__name__, "__package__": shap_impl.__package__, **names}
    exec(compile(source, "<earlier shap_impl>", "exec"), namespace)  # noqa: S102
    return types.SimpleNamespace(**namespace)


def _earlier_shap_impl() -> types.SimpleNamespace:
    return _shap_impl_as(_EARLIER_SHAP_IMPL, _encoded=_shap_impl()._encoded, quiet_warnings=quiet_warnings)


def _model_of(model_blob: EastVariant) -> tuple[Any, Any, Any]:
    """The fitted model in a model blob variant, and its categorical encoding."""
    from east_py_datascience.mapie.mapie_impl import extract_base_model_data

    data = model_blob.value["data"]
    if isinstance(data, EastVariant):
        blob, categorical_features, categorical_n = extract_base_model_data(data)
        return deserialize(blob)["mapie"], categorical_features, categorical_n
    return deserialize(data), None, None


def _same_as_cloudpickle(predict: Any, *args: Any, monkeypatch: pytest.MonkeyPatch) -> Any:
    """``predict(*args)`` through the package's loader, asserted equal to it through cloudpickle's."""
    restored = predict(*args)
    with monkeypatch.context() as m:
        for module_name, module in list(sys.modules.items()):
            if module_name.startswith("east_py_datascience") and getattr(module, "deserialize", None) is deserialize:
                m.setattr(module, "deserialize", lambda blob: cloudpickle.loads(bytes(blob)))
        before = predict(*args)
    assert equal_for(predict.east_platform_function["output"])(restored, before)
    return restored


def _earlier_kernel_explainer(build: Any, background: np.ndarray) -> EastVariant:
    import shap

    with quiet_warnings():
        explainer = shap.KernelExplainer(build, background)
    blob = cloudpickle.dumps(explainer)
    assert ("cloudpickle.cloudpickle", "_make_function") in globals_named(blob)
    return EastVariant("shap_kernel_explainer", EastStruct({"data": EastBlob(blob), "n_features": 3}))


def _earlier_closures() -> dict[str, tuple[Any, np.ndarray, str]]:
    """Each predict closure an earlier release saved, over a model of its type."""
    from east_py_datascience.mapie.mapie_impl import (
        mapie_uncertainty_predictor_classifier,
        mapie_uncertainty_predictor_regressor,
    )

    earlier = _earlier_shap_impl()
    mapie_split, mapie_features, mapie_n = _model_of(_mapie_regressor("xgboost", "split", X_CAT, **_CATEGORICAL))
    mapie_classifier, _, _ = _model_of(_mapie_classifier("lightgbm", "aps"))
    interval_width = mapie_uncertainty_predictor_regressor(_mapie_regressor("xgboost", "split"))
    set_size = mapie_uncertainty_predictor_classifier(_mapie_classifier("xgboost", "lac"))
    xgboost_categorical, _, _ = _model_of(_xgboost_regressor(X_CAT, **_CATEGORICAL))
    return {
        "margin": (earlier._margin_fn(xgboost_categorical, [0], [4], "shap_tree_explainer_create"), X_CAT, "KernelMargin"),
        "predict_torch": (earlier._get_predict_fn(_model_of(_torch()["model"])[0], "torch_mlp"), X, "KernelModelOutput"),
        "predict_first_target": (
            earlier._get_predict_fn(_model_of(_regressor_chain("xgboost"))[0], "regressor_chain"),
            X,
            "KernelModelOutput",
        ),
        "predict_point": (
            earlier._get_predict_fn(mapie_split, "mapie_split", mapie_features, mapie_n),
            X_CAT,
            "KernelModelOutput",
        ),
        "predict_proba": (earlier._get_predict_fn(mapie_classifier, "mapie_classifier"), X, "KernelModelOutput"),
        "predict_width": (
            earlier._get_predict_fn(deserialize(interval_width.value["data"])["mapie"], "mapie_interval_width"),
            X,
            "KernelModelOutput",
        ),
        "predict_set_size": (
            earlier._get_predict_fn(deserialize(set_size.value["data"])["mapie"], "mapie_set_size"),
            X,
            "KernelModelOutput",
        ),
    }


def test_earlier_kernel_explainers_load_as_named_objects(monkeypatch: pytest.MonkeyPatch) -> None:
    from east_py_datascience.shap.shap_impl import shap_compute_values

    for name, (closure, data, rebuilt_as) in _earlier_closures().items():
        explainer = _earlier_kernel_explainer(closure, data[:5])
        loaded = deserialize(explainer.value["data"]).model.f
        assert isinstance(loaded, LegacyFunction), name
        assert type(loaded.target).__name__ == rebuilt_as, name
        _same_as_cloudpickle(shap_compute_values, explainer, M(data[:2]), _FEATURE_NAMES, monkeypatch=monkeypatch)


def test_earlier_tree_explainers_load_with_shaps_own_link(monkeypatch: pytest.MonkeyPatch) -> None:
    import shap
    from east_py_datascience.shap.shap_impl import shap_compute_values

    model, _, _ = _model_of(_xgboost_regressor())
    blob = cloudpickle.dumps(shap.TreeExplainer(model))
    assert ("numba.core.serialize", "_unpickle__CustomPickled") in globals_named(blob)
    assert deserialize(EastBlob(blob)).link is shap.links.identity
    explainer = EastVariant("shap_tree_explainer", EastStruct({"data": EastBlob(blob), "n_features": 3}))
    _same_as_cloudpickle(shap_compute_values, explainer, M(X[:2]), _FEATURE_NAMES, monkeypatch=monkeypatch)


def test_earlier_kde_with_an_explicit_bandwidth_loads(monkeypatch: pytest.MonkeyPatch) -> None:
    from east_py_datascience.scipy.scipy_impl import FixedBandwidth, scipy_kde_evaluate
    from scipy import stats

    kde = stats.gaussian_kde(Y, bw_method=0.4)
    blob = cloudpickle.dumps(kde)
    assert ("cloudpickle.cloudpickle", "_make_function") in globals_named(blob)
    loaded = deserialize(EastBlob(blob))
    assert isinstance(loaded.covariance_factor.target, FixedBandwidth)
    assert loaded.covariance_factor() == 0.4
    model = EastVariant(
        "scipy_kde",
        EastStruct({
            "data": EastBlob(blob),
            "metadata": EastStruct({"bandwidth": float(kde.factor), "data_min": float(Y.min()), "data_max": float(Y.max())}),
        }),
    )
    _same_as_cloudpickle(scipy_kde_evaluate, model, V([-1.0, 0.0, 2.5]), monkeypatch=monkeypatch)


# ── Kernel explainers releases 1.0.1 to 1.0.109 saved ──────────────────────

# shap_impl's _get_predict_fn as releases 1.0.70 to 1.0.109 defined it,
# verbatim: its ``prepared`` closure names _categorical.apply_categorical.
_SHAP_IMPL_1_0_109 = '''
def _get_predict_fn(model, model_type: str, categorical_features=None, categorical_n=None):
    """The ``X -> prediction`` callable KernelExplainer perturbs, for a model type."""

    def prepared(X):
        # KernelExplainer hands the predict function plain arrays (or, with a
        # DataFrame background, frames); replay the training-time categorical
        # encoding on the raw values
        X_np = X.values if hasattr(X, "values") else X
        return apply_categorical(X_np, categorical_features, "shap_kernel_explainer", categorical_n)

    if model_type == "torch_mlp":
        import torch

        def predict_torch(X):
            model.eval()
            with torch.no_grad():
                output = model(torch.tensor(X, dtype=torch.float32)).numpy()
            return output.flatten() if output.shape[1] == 1 else output

        return predict_torch
    if model_type == "regressor_chain":
        # Multi-target: explain the first target
        def predict_first_target(X):
            pred = model.predict(X)
            return pred[:, 0] if pred.ndim > 1 else pred

        return predict_first_target
    if model_type in ("mapie_split", "mapie_cross", "mapie_cqr"):

        def predict_point(X):
            with quiet_warnings():
                y_pred, _ = model.predict_interval(prepared(X))
            return y_pred

        return predict_point
    if model_type == "mapie_classifier":

        def predict_proba(X):
            X_pred = prepared(X)
            with quiet_warnings():
                if hasattr(model, "estimator") and hasattr(model.estimator, "predict_proba"):
                    return model.estimator.predict_proba(X_pred)
                y_pred, _ = model.predict_set(X_pred)
                return y_pred

        return predict_proba
    if model_type == "mapie_interval_width":

        def predict_width(X):
            with quiet_warnings():
                _, y_intervals = model.predict_interval(prepared(X))
            return y_intervals[:, 1, 0] - y_intervals[:, 0, 0]

        return predict_width
    if model_type == "mapie_set_size":

        def predict_set_size(X):
            with quiet_warnings():
                _, y_sets = model.predict_set(prepared(X))
            return y_sets[:, :, 0].sum(axis=1).astype(float)

        return predict_set_size
    # Tree models, NGBoost and GP: the point prediction
    return model.predict
'''

# ... and as releases 1.0.1 to 1.0.69 defined it, verbatim: a ``predict_fn``
# closure per model type, and lambdas over the rest.
_SHAP_IMPL_1_0_69 = '''
def _get_predict_fn(model, model_type: str, categorical_features=None, categorical_n=None):
    """Get appropriate predict function for model type."""
    try:
        if model_type == "torch_mlp":
            # Torch model needs special handling
            import torch

            def predict_fn(X):
                try:
                    model.eval()
                    with torch.no_grad():
                        X_tensor = torch.tensor(X, dtype=torch.float32)
                        output = model(X_tensor).numpy()
                    return output.flatten() if output.shape[1] == 1 else output
                except Exception as e:
                    raise RuntimeError(
                        f"_get_predict_fn: Torch prediction failed - {e}"
                    ) from e

            return predict_fn
        elif model_type == "ngboost_regressor":
            # NGBoost predict returns mean
            return lambda X: model.predict(X)
        elif model_type == "gp_regressor":
            # GP predict returns mean
            return lambda X: model.predict(X)
        elif model_type == "regressor_chain":
            # RegressorChain predict returns multi-target predictions
            # For SHAP, we return the first target (or could average)
            return (
                lambda X: model.predict(X)[:, 0]
                if model.predict(X).ndim > 1
                else model.predict(X)
            )
        elif model_type in ("mapie_split", "mapie_cross", "mapie_cqr"):
            # MAPIE regressor - returns point prediction from predict_interval
            import warnings

            def predict_fn(X):
                # Apply categorical features if needed
                X_pred = _apply_categorical_for_predict(X, categorical_features, categorical_n)
                with warnings.catch_warnings():
                    warnings.filterwarnings("ignore", category=Warning)
                    y_pred, _ = model.predict_interval(X_pred)
                return y_pred

            return predict_fn
        elif model_type == "mapie_classifier":
            # MAPIE classifier - returns class probabilities
            import warnings

            def predict_fn(X):
                # Apply categorical features if needed
                X_pred = _apply_categorical_for_predict(X, categorical_features, categorical_n)
                with warnings.catch_warnings():
                    warnings.filterwarnings("ignore", category=Warning)
                    # Get base classifier for probabilities
                    if hasattr(model, "estimator") and hasattr(model.estimator, "predict_proba"):
                        return model.estimator.predict_proba(X_pred)
                    else:
                        # Fallback to predict_set probabilities via stored base_clf
                        y_pred, _ = model.predict_set(X_pred)
                        return y_pred

            return predict_fn
        elif model_type == "mapie_interval_width":
            # Uncertainty predictor for MAPIE regressor - returns interval width
            import warnings

            def predict_fn(X):
                X_pred = _apply_categorical_for_predict(X, categorical_features, categorical_n)
                with warnings.catch_warnings():
                    warnings.filterwarnings("ignore", category=Warning)
                    _, y_intervals = model.predict_interval(X_pred)
                    # Interval width = upper - lower
                    lower = y_intervals[:, 0, 0]
                    upper = y_intervals[:, 1, 0]
                    return upper - lower

            return predict_fn
        elif model_type == "mapie_set_size":
            # Uncertainty predictor for MAPIE classifier - returns set size
            import warnings

            def predict_fn(X):
                X_pred = _apply_categorical_for_predict(X, categorical_features, categorical_n)
                with warnings.catch_warnings():
                    warnings.filterwarnings("ignore", category=Warning)
                    _, y_sets = model.predict_set(X_pred)
                    # Set size = number of classes in prediction set
                    set_sizes = y_sets[:, :, 0].sum(axis=1).astype(float)
                    return set_sizes

            return predict_fn
        else:
            # Tree-based models
            return lambda X: model.predict(X)
    except Exception as e:
        raise RuntimeError(
            f"_get_predict_fn: Failed to create predict function - {e}"
        ) from e
'''


def _loads_as(explainer: EastVariant, rebuilt_as: str, monkeypatch: pytest.MonkeyPatch, data: np.ndarray) -> None:
    """The explainer's predict function loads as a ``rebuilt_as`` and explains as cloudpickle's load does."""
    from east_py_datascience.shap.shap_impl import shap_compute_values

    loaded = deserialize(explainer.value["data"]).model.f
    assert isinstance(loaded, LegacyFunction)
    assert type(loaded.target).__name__ == rebuilt_as
    _same_as_cloudpickle(shap_compute_values, explainer, M(data[:2]), _FEATURE_NAMES, monkeypatch=monkeypatch)


def test_kernel_explainers_of_releases_1_0_70_to_1_0_109_load(monkeypatch: pytest.MonkeyPatch) -> None:
    from east_py_datascience._categorical import apply_categorical

    release = _shap_impl_as(_SHAP_IMPL_1_0_109, apply_categorical=apply_categorical, quiet_warnings=quiet_warnings)
    mapie_split, features, n = _model_of(_mapie_regressor("xgboost", "split", X_CAT, **_CATEGORICAL))
    explainer = _earlier_kernel_explainer(release._get_predict_fn(mapie_split, "mapie_split", features, n), X_CAT[:5])
    assert ("east_py_datascience._categorical", "apply_categorical") in globals_named(bytes(explainer.value["data"]))
    _loads_as(explainer, "KernelModelOutput", monkeypatch, X_CAT)


def test_kernel_explainers_of_releases_1_0_1_to_1_0_69_load(monkeypatch: pytest.MonkeyPatch) -> None:
    """A torch model's ``predict_fn``, and the lambdas: a model's ``predict``, a RegressorChain's first target."""
    release = _shap_impl_as(_SHAP_IMPL_1_0_69)
    models = {
        "torch_mlp": (_torch()["model"], "KernelModelOutput"),
        "ngboost_regressor": (_ngboost("normal"), "method"),
        "gp_regressor": (_gp(), "method"),
        "regressor_chain": (_regressor_chain("xgboost"), "KernelModelOutput"),
        "xgboost_regressor": (_xgboost_regressor(), "method"),
    }
    for model_type, (model_blob, rebuilt_as) in models.items():
        explainer = _earlier_kernel_explainer(release._get_predict_fn(_model_of(model_blob)[0], model_type), X[:5])
        _loads_as(explainer, rebuilt_as, monkeypatch, X)


def test_mapie_kernel_explainers_of_releases_1_0_1_to_1_0_69_stay_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    """Their closure names shap_impl._apply_categorical_for_predict, which no release since has.

    cloudpickle fails on that name; the loader refuses the closure itself, whose
    free variables are those of no function it rebuilds.
    """
    shap_impl = _shap_impl()

    def _apply_categorical_for_predict(X: Any, categorical_features: Any, categorical_n: Any = None) -> Any:
        return X

    # Named as those releases' module function was, so cloudpickle saves it by name
    _apply_categorical_for_predict.__module__ = shap_impl.__name__
    _apply_categorical_for_predict.__qualname__ = "_apply_categorical_for_predict"
    mapie_split, _, _ = _model_of(_mapie_regressor("xgboost", "split"))
    with monkeypatch.context() as m:
        m.setattr(shap_impl, "_apply_categorical_for_predict", _apply_categorical_for_predict, raising=False)
        release = _shap_impl_as(_SHAP_IMPL_1_0_69, _apply_categorical_for_predict=_apply_categorical_for_predict)
        explainer = _earlier_kernel_explainer(release._get_predict_fn(mapie_split, "mapie_split"), X[:5])
    blob = bytes(explainer.value["data"])
    assert (shap_impl.__name__, "_apply_categorical_for_predict") in globals_named(blob)
    with pytest.raises(AttributeError, match="_apply_categorical_for_predict"):
        cloudpickle.loads(blob)
    with pytest.raises(RuntimeError, match=_refusal(shap_impl.__name__, r"_get_predict_fn\.<locals>\.predict_fn")):
        deserialize(EastBlob(blob))
