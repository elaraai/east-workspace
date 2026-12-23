#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The portable model blobs are read from bytes that come from outside: they refuse what they cannot read.

Every reader of a portable blob (``_blob_codec.py``'s ``BlobReader`` under the
GP, SciPy, Sklearn, PyMC and LightGBM readers, and XGBoost's quantile
container) is handed:

- a pickle - a payload whose load would call a function, and the pickled
  model an earlier release saved for that reader - and refuses it as a blob
  of an earlier release, never unpickling it;
- every truncation of a blob it wrote, and the blob with bytes after it,
  and refuses each naming the function;
- a blob whose counts, lengths or shapes contradict what it holds - a
  string that is not UTF-8, arrays of other sizes than their shape, a
  component count no weights hold, a target order that leaves an output
  column unwritten, an empty or negative posterior dimension, a quantile
  model longer than the container - and refuses it as a corrupted blob
  before anything is shaped or sliced from those counts.
"""

from __future__ import annotations

import importlib
import json
import re
from collections.abc import Callable
from typing import Any, NamedTuple

import cloudpickle
import numpy as np
import pytest
from east import none, some, variant
from east.types.values import EastBlob, EastVariant
from east_py_datascience._blob_codec import LEGACY_RETRAIN_MESSAGE, BlobReader, BlobWriter

from tests.blob_payloads import CALLS, calls_record, naming
from tests.test_saved_globals import VI, Y_CLASS, M, V, X, Y, config


@pytest.fixture(autouse=True)
def _no_calls() -> None:
    CALLS.clear()


# ── The readers ─────────────────────────────────────────────────────────────


class Reader(NamedTuple):
    """A platform function that reads a portable blob, a model it reads, and the blob's field."""

    fn: str
    model: Callable[[], EastVariant]
    read: Callable[[EastVariant], Any]
    blob_type: Any
    field: str = "data"


def _gp() -> EastVariant:
    from east_py_datascience.gp.gp_impl import gp_train
    from east_py_datascience.types import GPConfigType

    return gp_train(M(X[:15]), V(Y[:15]), config(GPConfigType, random_state=some(0)))


def _interp(kind: str) -> Callable[[], EastVariant]:
    def fit() -> EastVariant:
        from east_py_datascience.scipy.scipy_impl import scipy_interpolate_1d_fit
        from east_py_datascience.types import InterpolateConfigType, InterpolationKindType

        x = np.linspace(0.0, 9.0, 10)
        return scipy_interpolate_1d_fit(V(x), V(np.sin(x)), config(InterpolateConfigType, kind=some(variant(kind, None, InterpolationKindType))))

    return fit


def _kde() -> EastVariant:
    from east_py_datascience.scipy.scipy_impl import scipy_kde_fit
    from east_py_datascience.types import KdeConfigType

    return scipy_kde_fit(V(Y), config(KdeConfigType))


def _scaler(kind: str) -> Callable[[], EastVariant]:
    def fit() -> EastVariant:
        return _sk(f"sklearn_{kind}_scaler_fit")(M(X))

    return fit


def _label_encoder() -> EastVariant:
    from east_py_datascience.sklearn.sklearn import sklearn_label_encoder_fit

    return sklearn_label_encoder_fit(VI([3, 1, 3, 7, 1]))


def _ordinal_encoder() -> EastVariant:
    from east_py_datascience.sklearn.sklearn import sklearn_ordinal_encoder_fit

    return sklearn_ordinal_encoder_fit(M(np.array([[0.0, 10.0], [1.0, 20.0], [2.0, 10.0]])))


def _gmm(covariance: str) -> Callable[[], EastVariant]:
    def fit() -> EastVariant:
        from east_py_datascience.sklearn.sklearn import sklearn_gmm_fit
        from east_py_datascience.types import GMMConfigType, GMMCovarianceType

        cfg = config(GMMConfigType, n_components=some(2), covariance_type=some(variant(covariance, None, GMMCovarianceType)), random_state=some(0))
        return sklearn_gmm_fit(M(X), cfg)

    return fit


def _chain() -> EastVariant:
    from east_py_datascience.sklearn.sklearn import sklearn_regressor_chain_train
    from east_py_datascience.types import (
        GPConfigType,
        RegressorChainBaseConfigType,
        RegressorChainConfigType,
    )

    cfg = config(
        RegressorChainConfigType,
        base_estimator=variant("gp", config(GPConfigType, random_state=some(0)), RegressorChainBaseConfigType),
        random_state=some(0),
    )
    return sklearn_regressor_chain_train(M(X[:20]), M(np.stack([Y[:20], 2 * Y[:20]], axis=1)), cfg)


def _pymc() -> EastVariant:
    """A regression posterior of two chains of four draws, written as the trainers write one."""
    from east_py_datascience.pymc import PyMCModelBlobType
    from east_py_datascience.pymc._blob import PortablePyMC, encode_portable_pymc

    rng = np.random.default_rng(0)
    data = encode_portable_pymc(PortablePyMC(
        model_type="regression", method="mcmc", include_intercept=True, pooling="partial",
        n_features=3, n_targets=1, n_groups=0, n_chains=2, n_draws=4, n_divergences=0,
        variables={"beta": rng.normal(size=(2, 4, 3, 1)), "intercept": rng.normal(size=(2, 4, 1))},
    ))
    return variant("pymc_regression", {"data": data, "n_features": 3, "n_targets": 1, "include_intercept": True}, PyMCModelBlobType)


def _lightgbm(kind: str) -> Callable[[], EastVariant]:
    def fit() -> EastVariant:
        from east_py_datascience.lightgbm.lightgbm_impl import (
            lightgbm_train_classifier,
            lightgbm_train_regressor,
        )
        from east_py_datascience.types import LightGBMConfigType

        cfg = config(LightGBMConfigType, n_estimators=some(5), min_child_samples=some(5), random_state=some(0))
        if kind == "regressor":
            return lightgbm_train_regressor(M(X), V(Y), cfg)
        return lightgbm_train_classifier(M(X), VI(Y_CLASS), cfg)

    return fit


def _xgboost_quantile() -> EastVariant:
    from east_py_datascience.types import XGBoostQuantileConfigType
    from east_py_datascience.xgboost.xgboost_impl import xgboost_train_quantile

    cfg = config(XGBoostQuantileConfigType, quantiles=V([0.1, 0.9]), n_estimators=some(3), max_depth=some(2), random_state=some(0))
    return xgboost_train_quantile(M(X), V(Y), cfg)


def _xgboost(kind: str) -> Callable[[], EastVariant]:
    def fit() -> EastVariant:
        from east_py_datascience.types import XGBoostConfigType
        from east_py_datascience.xgboost.xgboost_impl import (
            xgboost_train_classifier,
            xgboost_train_regressor,
        )

        cfg = config(XGBoostConfigType, n_estimators=some(3), max_depth=some(2), random_state=some(0))
        if kind == "regressor":
            return xgboost_train_regressor(M(X), V(Y), cfg)
        return xgboost_train_classifier(M(X), VI(Y_CLASS), cfg)

    return fit


def _xgboost_chain() -> EastVariant:
    from east_py_datascience.types import (
        RegressorChainBaseConfigType,
        RegressorChainConfigType,
        XGBoostConfigType,
    )

    base = config(XGBoostConfigType, n_estimators=some(3), max_depth=some(2), random_state=some(0))
    cfg = config(RegressorChainConfigType, base_estimator=variant("xgboost", base, RegressorChainBaseConfigType), random_state=some(0))
    return _sk("sklearn_regressor_chain_train")(M(X[:20]), M(np.stack([Y[:20], 2 * Y[:20]], axis=1)), cfg)


def _sk(name: str) -> Callable[..., Any]:
    """A function of the sklearn module (the package exports its platform list under the module's name)."""
    return getattr(importlib.import_module("east_py_datascience.sklearn.sklearn"), name)


def _readers() -> dict[str, Reader]:
    from east_py_datascience.gp.gp_impl import gp_predict, gp_predict_std
    from east_py_datascience.lightgbm.lightgbm_impl import lightgbm_predict, lightgbm_predict_proba
    from east_py_datascience.pymc import PyMCModelBlobType, PyMCPredictConfigType
    from east_py_datascience.pymc.pymc_impl import pymc_posterior_samples, pymc_predict
    from east_py_datascience.scipy.scipy_impl import (
        scipy_interpolate_1d_predict,
        scipy_kde_evaluate,
    )
    from east_py_datascience.types import (
        GPModelBlobType,
        LightGBMModelBlobType,
        ScipyModelBlobType,
        SklearnModelBlobType,
        XGBoostModelBlobType,
    )
    from east_py_datascience.xgboost.xgboost_impl import (
        xgboost_predict,
        xgboost_predict_class,
        xgboost_predict_quantile,
    )

    predict_config = config(PyMCPredictConfigType, n_samples=some(3))
    readers = {
        "gp_predict": Reader("gp_predict", _gp, lambda m: gp_predict(m, M(X[:3])), GPModelBlobType),
        "gp_predict_std": Reader("gp_predict_std", _gp, lambda m: gp_predict_std(m, M(X[:3])), GPModelBlobType),
        "scipy_interpolate_1d_predict_linear": Reader(
            "scipy_interpolate_1d_predict", _interp("linear"), lambda m: scipy_interpolate_1d_predict(m, V([0.5, 4.0])), ScipyModelBlobType
        ),
        "scipy_interpolate_1d_predict_cubic": Reader(
            "scipy_interpolate_1d_predict", _interp("cubic"), lambda m: scipy_interpolate_1d_predict(m, V([0.5, 4.0])), ScipyModelBlobType
        ),
        "scipy_kde_evaluate": Reader("scipy_kde_evaluate", _kde, lambda m: scipy_kde_evaluate(m, V([0.0, 1.0])), ScipyModelBlobType),
        "sklearn_label_encoder_transform": Reader(
            "sklearn_label_encoder_transform", _label_encoder, lambda m: _sk("sklearn_label_encoder_transform")(m, VI([7, 1])), SklearnModelBlobType
        ),
        "sklearn_label_encoder_inverse_transform": Reader(
            "sklearn_label_encoder_inverse_transform", _label_encoder,
            lambda m: _sk("sklearn_label_encoder_inverse_transform")(m, VI([0, 2])), SklearnModelBlobType,
        ),
        "sklearn_ordinal_encoder_transform": Reader(
            "sklearn_ordinal_encoder_transform", _ordinal_encoder,
            lambda m: _sk("sklearn_ordinal_encoder_transform")(m, M(np.array([[1.0, 20.0]]))), SklearnModelBlobType,
        ),
        "sklearn_regressor_chain_predict": Reader(
            "sklearn_regressor_chain_predict", _chain, lambda m: _sk("sklearn_regressor_chain_predict")(m, M(X[:3])), SklearnModelBlobType
        ),
        "pymc_predict": Reader("pymc_predict", _pymc, lambda m: pymc_predict(m, M(X[:3]), predict_config), PyMCModelBlobType),
        "pymc_posterior_samples": Reader(
            "pymc_posterior_samples", _pymc, lambda m: pymc_posterior_samples(m, "beta", 3), PyMCModelBlobType
        ),
        "lightgbm_predict": Reader("lightgbm_predict", _lightgbm("regressor"), lambda m: lightgbm_predict(m, M(X[:3])), LightGBMModelBlobType),
        "lightgbm_predict_proba": Reader(
            "lightgbm_predict_proba", _lightgbm("classifier"), lambda m: lightgbm_predict_proba(m, M(X[:3])), LightGBMModelBlobType
        ),
        "xgboost_predict_quantile": Reader(
            "xgboost_predict_quantile", _xgboost_quantile, lambda m: xgboost_predict_quantile(m, M(X[:3])), XGBoostModelBlobType
        ),
        "xgboost_predict": Reader("xgboost_predict", _xgboost("regressor"), lambda m: xgboost_predict(m, M(X[:3])), XGBoostModelBlobType),
        "xgboost_predict_class": Reader(
            "xgboost_predict_class", _xgboost("classifier"), lambda m: xgboost_predict_class(m, M(X[:3])), XGBoostModelBlobType
        ),
        "sklearn_regressor_chain_predict_xgboost": Reader(
            "sklearn_regressor_chain_predict", _xgboost_chain,
            lambda m: _sk("sklearn_regressor_chain_predict")(m, M(X[:3])), SklearnModelBlobType,
        ),
    }
    for kind in ("standard", "min_max", "robust"):
        fn = f"sklearn_{kind}_scaler_transform"
        readers[fn] = Reader(fn, _scaler(kind), lambda m, fn=fn: _sk(fn)(m, M(X[:3])), SklearnModelBlobType, "onnx")
    for covariance in ("full", "tied", "diag", "spherical"):
        for fn in ("sklearn_gmm_predict", "sklearn_gmm_predict_proba", "sklearn_gmm_score_samples", "sklearn_gmm_bic", "sklearn_gmm_aic"):
            readers[f"{fn}_{covariance}"] = Reader(fn, _gmm(covariance), lambda m, fn=fn: _sk(fn)(m, M(X[:3])), SklearnModelBlobType)
        readers[f"sklearn_gmm_sample_{covariance}"] = Reader(
            "sklearn_gmm_sample", _gmm(covariance), lambda m: _sk("sklearn_gmm_sample")(m, 4), SklearnModelBlobType
        )
    return readers


READERS = _readers()
_MODELS: dict[Callable[[], EastVariant], EastVariant] = {}


def model_of(reader: Reader) -> EastVariant:
    """The reader's model, trained once."""
    if reader.model not in _MODELS:
        _MODELS[reader.model] = reader.model()
    return _MODELS[reader.model]


def blob_of(reader: Reader) -> bytes:
    return bytes(model_of(reader).value[reader.field])


def with_blob(reader: Reader, data: bytes) -> EastVariant:
    """The reader's model with its blob replaced by ``data``."""
    model = model_of(reader)
    return variant(model.type, {**dict(model.value.items()), reader.field: EastBlob(data)}, reader.blob_type)


def refused(reader: Reader, data: bytes, pattern: str) -> None:
    """``data`` is refused by the reader with a ``RuntimeError`` naming its function and matching ``pattern``.

    The regressor chain reads its blob inside its prediction, whose failures it
    words as ``Prediction failed ... - {the refusal}``.
    """
    with pytest.raises(RuntimeError) as error:
        reader.read(with_blob(reader, data))
    message = str(error.value)
    prefix = re.escape(reader.fn) + r": (Prediction failed with X shape \(\d+, \d+\) - " + re.escape(reader.fn) + ": )?"
    # A library's own wording (XGBoost's) runs over lines
    assert re.match(prefix + pattern, message, re.DOTALL), message


def test_every_model_reads_back() -> None:
    """The models every refusal below starts from are ones their readers read."""
    for reader in READERS.values():
        reader.read(model_of(reader))


# ── A pickle handed to a portable reader ────────────────────────────────────


def _earlier_pickle(fn: str) -> bytes:
    """The model an earlier release saved for ``fn``'s blob: the fitted library object, cloudpickled."""
    import lightgbm as lgb
    import xgboost as xgb
    from scipy.interpolate import interp1d
    from scipy.stats import gaussian_kde
    from sklearn.gaussian_process import GaussianProcessRegressor
    from sklearn.mixture import GaussianMixture
    from sklearn.multioutput import RegressorChain
    from sklearn.preprocessing import (
        LabelEncoder,
        MinMaxScaler,
        OrdinalEncoder,
        RobustScaler,
        StandardScaler,
    )

    x = np.linspace(0.0, 9.0, 10)
    if fn.startswith("gp_"):
        return cloudpickle.dumps(GaussianProcessRegressor().fit(X[:10], Y[:10]))
    if fn == "scipy_interpolate_1d_predict":
        return cloudpickle.dumps(interp1d(x, np.sin(x)))
    if fn == "scipy_kde_evaluate":
        return cloudpickle.dumps(gaussian_kde(Y))
    if "scaler" in fn:
        scaler = {"standard": StandardScaler, "min_max": MinMaxScaler, "robust": RobustScaler}[fn.split("_scaler")[0][8:]]
        return cloudpickle.dumps(scaler().fit(X))
    if fn.startswith("sklearn_label_encoder"):
        return cloudpickle.dumps(LabelEncoder().fit([3, 1, 7]))
    if fn.startswith("sklearn_ordinal_encoder"):
        return cloudpickle.dumps(OrdinalEncoder().fit(X[:5]))
    if fn.startswith("sklearn_gmm"):
        return cloudpickle.dumps(GaussianMixture(2, random_state=0).fit(X))
    if fn == "sklearn_regressor_chain_predict":
        return cloudpickle.dumps(RegressorChain(GaussianProcessRegressor()).fit(X[:10], np.stack([Y[:10], Y[:10]], axis=1)))
    if fn.startswith("pymc_"):
        return naming("arviz.data.inference_data", "InferenceData")
    if fn.startswith("lightgbm_"):
        return cloudpickle.dumps(lgb.LGBMRegressor(n_estimators=3, verbose=-1).fit(X, Y))
    return cloudpickle.dumps({0.5: xgb.XGBRegressor(n_estimators=3).fit(X, Y)})


def _pickle_refusal(reader: Reader) -> str:
    """The one wording, or for a LightGBM or XGBoost blob the conversion that reads it."""
    if reader.fn.startswith("lightgbm_"):
        return re.escape("the model blob is from before the portable LightGBM form (a cloudpickle); re-save it once with lightgbm_resave on the python runner") + "$"
    if reader.fn.startswith("xgboost_"):
        return re.escape("the model blob is from before the UBJSON form (a cloudpickle); re-save it once with xgboost_resave on the python runner") + "$"
    return re.escape(LEGACY_RETRAIN_MESSAGE) + "$"


@pytest.mark.parametrize("label", sorted(READERS))
@pytest.mark.parametrize("protocol", [0, 2, 5])
def test_a_pickle_is_refused_unread(label: str, protocol: int) -> None:
    reader = READERS[label]
    with pytest.raises(RuntimeError, match=rf"^{re.escape(reader.fn)}: "):
        reader.read(with_blob(reader, calls_record("loaded", protocol)))
    assert CALLS == []


@pytest.mark.parametrize("label", sorted(READERS))
def test_an_earlier_releases_pickle_is_refused_as_one(label: str) -> None:
    reader = READERS[label]
    refused(reader, calls_record("loaded"), _pickle_refusal(reader))
    refused(reader, _earlier_pickle(reader.fn), _pickle_refusal(reader))
    assert CALLS == []


# ── Truncated and trailing bytes ────────────────────────────────────────────

#: The refusals a cut or a tail meets: the codec's own, or the container's, or a library's of its model text
_CUT = (
    r"(truncated model blob|unexpected trailing bytes in (the quantile )?model blob|the quantile model blob is cut short"
    r"|the quantile model blob is not one this runner reads|corrupted model blob \(.*\)|" + re.escape(LEGACY_RETRAIN_MESSAGE)
    + r"|the model blob is from before .*)"
)


@pytest.mark.parametrize("label", sorted(READERS))
def test_every_truncation_is_refused(label: str) -> None:
    reader = READERS[label]
    blob = blob_of(reader)
    # Every cut through the header and every length field; the model bodies by stride
    cuts = sorted(set(range(min(len(blob), 512))) | set(range(512, len(blob), max(1, len(blob) // 512))))
    for n in cuts:
        refused(reader, blob[:n], _CUT)


@pytest.mark.parametrize("label", sorted(READERS))
def test_trailing_bytes_are_refused(label: str) -> None:
    reader = READERS[label]
    refused(reader, blob_of(reader) + b"\x00", _CUT)


# ── Counts, lengths and shapes that contradict what the blob holds ──────────


def _corrupt(what: str) -> str:
    return re.escape(f"corrupted model blob ({what})") + "$"


def _gp_blob(n_samples: int, n_features: int, inputs: int, factor: int, dual: int) -> bytes:
    """A GP blob whose header gives ``n_samples`` x ``n_features`` over arrays of the given value counts."""
    w = BlobWriter(b"E3GPR001")
    w.u8(0)
    w.u64(n_samples)
    w.u64(n_features)
    for value in (1.0, 1.0, 0.0, 1e-10, 0.0, 1.0):
        w.f64(value)
    for count in (inputs, factor, dual):
        w.f64_vec(np.zeros(count))
    return w.to_bytes()


def test_gp_arrays_of_other_sizes_than_their_shape_are_refused() -> None:
    reader = READERS["gp_predict"]
    refused(reader, _gp_blob(5, 3, 12, 25, 5), _corrupt("the training inputs holds 12 values, not the shape [5, 3]"))
    refused(reader, _gp_blob(4, 3, 12, 4, 4), _corrupt("the Cholesky factor holds 4 values, not the shape [4, 4]"))
    refused(reader, _gp_blob(4, 3, 12, 16, 3), _corrupt("the dual coefficients holds 3 values, not the shape [4]"))
    # A sample count no array holds: shaped by nothing
    refused(reader, _gp_blob(2**40, 1, 0, 0, 0), _corrupt("the training inputs holds 0 values, not the shape [1099511627776, 1]"))
    # No samples, or no features
    for n_samples, n_features in ((0, 3), (4, 0)):
        refused(reader, _gp_blob(n_samples, n_features, 0, 0, 0), re.escape("corrupted GP blob: dimensions must be positive") + "$")


def _interp_blob(kind: int, x: int, y: int, t: int, c: int) -> bytes:
    w = BlobWriter(b"E3INT001")
    w.u8(kind)
    for n in (x, y, t, c):
        w.f64_vec(np.arange(n, dtype=np.float64))
    return w.to_bytes()


def test_interpolators_that_hold_no_curve_are_refused() -> None:
    reader = READERS["scipy_interpolate_1d_predict_linear"]
    refused(reader, _interp_blob(0, 0, 0, 0, 0), _corrupt("0 knots and 0 values, not one value per knot"))
    refused(reader, _interp_blob(0, 5, 2, 0, 0), _corrupt("5 knots and 2 values, not one value per knot"))
    refused(reader, _interp_blob(2, 5, 5, 5, 5), _corrupt("5 knots and 5 coefficients, which are no spline of degree 3"))
    refused(reader, _interp_blob(1, 5, 5, 8, 2), _corrupt("8 knots and 2 coefficients, which are no spline of degree 2"))


def test_kde_weights_of_another_count_are_refused() -> None:
    w = BlobWriter(b"E3KDE001")
    for value in (0.5, 1.0, 1.0):
        w.f64(value)
    w.f64_vec(np.arange(4.0))
    w.f64_vec(np.ones(3))
    refused(READERS["scipy_kde_evaluate"], w.to_bytes(), _corrupt("the weights holds 3 values, not the shape [4]"))


def test_scaler_scales_of_another_count_are_refused() -> None:
    w = BlobWriter(b"E3SCL001")
    w.u8(0)
    w.f64_vec(np.zeros(3))
    w.f64_vec(np.ones(2))
    refused(READERS["sklearn_standard_scaler_transform"], w.to_bytes(), _corrupt("the scale holds 2 values, not the shape [3]"))


def _gmm_blob(cov: int, k: int, d: int, weights: int, means: int, cov_values: int) -> bytes:
    w = BlobWriter(b"E3GMM001")
    w.u8(cov)
    w.u64(k)
    w.u64(d)
    w.u8(1)
    w.u64(1)
    w.f64(0.0)
    w.f64_vec(np.ones(weights))
    w.f64_vec(np.zeros(means))
    w.f64_vec(np.ones(cov_values))
    w.f64_vec(np.ones(cov_values))
    return w.to_bytes()


@pytest.mark.parametrize("fn", ["sklearn_gmm_predict", "sklearn_gmm_sample"])
def test_a_component_count_no_weights_hold_is_refused(fn: str) -> None:
    """A count of 2**40 components over empty arrays is refused before anything is shaped by it."""
    reader = READERS[f"{fn}_spherical"]
    refused(reader, _gmm_blob(3, 2**40, 0, 0, 0, 0), _corrupt("the weights holds 0 values, not the shape [1099511627776]"))
    refused(reader, _gmm_blob(0, 2, 3, 2, 5, 18), _corrupt("the means holds 5 values, not the shape [2, 3]"))
    refused(reader, _gmm_blob(0, 2, 3, 2, 6, 9), _corrupt("the covariances holds 9 values, not the shape [2, 3, 3]"))


def test_a_chain_order_that_leaves_a_target_unwritten_is_refused() -> None:
    reader = READERS["sklearn_regressor_chain_predict"]
    r = BlobReader(blob_of(reader), b"E3CHN001", "spec")
    base, n_features, n_targets, order = r.u8(), r.u64(), r.u64(), r.i64_vec()
    children = [r.raw_bytes() for _ in range(n_targets)]
    assert order.tolist() == [0, 1]

    def chain(new_order: list[int]) -> bytes:
        w = BlobWriter(b"E3CHN001")
        w.u8(base)
        w.u64(n_features)
        w.u64(n_targets)
        w.i64_vec(new_order)
        for child in children:
            w.raw_bytes(child)
        return w.to_bytes()

    for new_order in ([0, 0], [1], [0, 2], [0, 1, 1]):
        refused(reader, chain(new_order), re.escape("corrupted RegressorChain blob: order is not a permutation of 0..1") + "$")
    reader.read(with_blob(reader, chain([1, 0])))


def _pymc_blob(n_chains: int, n_draws: int, shape: list[int], values: int, name: bytes = b"beta") -> bytes:
    w = BlobWriter(b"E3PMC001")
    for byte in (0, 0, 0, 1):
        w.u8(byte)
    for count in (3, 1, 0, n_chains, n_draws, 0, 0, 1):
        w.u64(count)
    w.raw_bytes(name)
    w.i64_vec(shape)
    w.f64_vec(np.zeros(values))
    return w.to_bytes()


@pytest.mark.parametrize("fn", ["pymc_predict", "pymc_posterior_samples"])
def test_posterior_shapes_that_contradict_the_draws_are_refused(fn: str) -> None:
    reader = READERS[fn]
    refused(reader, _pymc_blob(1, 1, [-1], 3), _corrupt("the posterior variable 'beta' has the shape [-1]"))
    refused(reader, _pymc_blob(1, 1, [0, 2**40], 0), _corrupt("the posterior variable 'beta' has the shape [0, 1099511627776]"))
    refused(reader, _pymc_blob(0, 4, [3, 1], 0), _corrupt("0 chains of 4 draws"))
    refused(reader, _pymc_blob(2, 4, [3, 1], 23), _corrupt("the posterior variable 'beta' holds 23 values, not the shape [2, 4, 3, 1]"))
    refused(reader, _pymc_blob(1, 1, [3, 1], 3, name=b"\xff\xfe"), _corrupt("a string that is not UTF-8"))


def _lightgbm_blob(text: bytes) -> bytes:
    w = BlobWriter(b"E3LGB001")
    w.u8(0)
    w.i64_vec([])
    w.raw_bytes(text)
    return w.to_bytes()


def test_a_lightgbm_model_text_it_cannot_read_is_refused() -> None:
    from east_py_datascience.lightgbm.lightgbm_impl import lightgbm_resave

    reader = READERS["lightgbm_predict"]
    refused(reader, _lightgbm_blob(b"\xff\xfe"), _corrupt("a string that is not UTF-8"))
    refused(reader, _lightgbm_blob(b"not a model"), r"corrupted model blob \(LightGBM cannot read its model: .*\)$")
    with pytest.raises(RuntimeError, match=r"^lightgbm_resave: corrupted model blob \(LightGBM cannot read its model: "):
        lightgbm_resave(with_blob(reader, _lightgbm_blob(b"not a model")))


def _quantile_container(entries: list[tuple[float, bytes]], count: int | None = None, length_extra: int = 0) -> bytes:
    import struct

    out = bytearray(struct.pack("<8sI", b"E3XGBQ01", len(entries) if count is None else count))
    for q, data in entries:
        out += struct.pack("<dQ", q, len(data) + length_extra) + data
    return bytes(out)


def _quantile_entries() -> list[tuple[float, bytes]]:
    blob = blob_of(READERS["xgboost_predict_quantile"])
    import struct

    count = struct.unpack_from("<I", blob, 8)[0]
    at, entries = 12, []
    for _ in range(count):
        q, length = struct.unpack_from("<dQ", blob, at)
        at += 16
        entries.append((q, blob[at : at + length]))
        at += length
    return entries


def test_a_quantile_container_that_overstates_its_models_is_refused() -> None:
    from east_py_datascience.types import XGBoostModelBlobType
    from east_py_datascience.xgboost.xgboost_impl import xgboost_resave

    reader = READERS["xgboost_predict_quantile"]
    entries = _quantile_entries()
    model = model_of(reader)
    for data, pattern in (
        (_quantile_container(entries, count=3), "the quantile model blob is cut short"),
        (_quantile_container(entries[:1], length_extra=2**40), "the quantile model blob is cut short"),
        (_quantile_container(entries) + b"\x00", "unexpected trailing bytes in the quantile model blob"),
        (b"E3XGBQ01\x01", "the quantile model blob is cut short"),
        (_quantile_container([(0.5, b"{not ubjson")]), r"corrupted model blob \(not an XGBoost UBJSON model: .*\)"),
        (_quantile_container([(0.5, b"{}")]), r"corrupted model blob \(XGBoost cannot read its model: .*\)"),
    ):
        refused(reader, data, pattern)
        resave = variant(model.type, {**dict(model.value.items()), "data": EastBlob(data)}, XGBoostModelBlobType)
        with pytest.raises(RuntimeError) as error:
            xgboost_resave(resave)
        assert re.match(rf"xgboost_resave: {pattern}", str(error.value), re.DOTALL), str(error.value)


def test_xgboost_models_it_cannot_read_are_refused_by_the_resave() -> None:
    import xgboost as xgb
    from east_py_datascience.types import XGBoostModelBlobType
    from east_py_datascience.xgboost.xgboost_impl import xgboost_resave

    def regressor(data: bytes) -> EastVariant:
        fields = {"data": EastBlob(data), "n_features": 3, "categorical_features": none, "categorical_n": none}
        return variant("xgboost_regressor", fields, XGBoostModelBlobType)

    with pytest.raises(RuntimeError, match=r"^xgboost_resave: corrupted model blob \(not an XGBoost UBJSON model: "):
        xgboost_resave(regressor(b"{not ubjson"))
    # Whole UBJSON that is no model: XGBoost's own refusal
    with pytest.raises(RuntimeError, match=r"^xgboost_resave: corrupted model blob \(XGBoost cannot read its model: "):
        xgboost_resave(regressor(b"{}"))

    classifier = xgb.XGBClassifier(n_estimators=2).fit(X, (Y > 0).astype(int))
    booster = classifier.get_booster()
    booster.set_attr(east_classes=json.dumps({"not": "labels"}))
    labelled = variant(
        "xgboost_classifier",
        {"data": EastBlob(bytes(booster.save_raw("ubj"))), "n_features": 3, "n_classes": 2,
         "categorical_features": none, "categorical_n": none},
        XGBoostModelBlobType,
    )
    with pytest.raises(RuntimeError, match=r"^xgboost_resave: corrupted model blob \(its class labels are not a list of integers\)$"):
        xgboost_resave(labelled)


# ── XGBoost's UBJSON, checked before XGBoost reads it ───────────────────────
#
# XGBoost's own reader aborts the process on an empty buffer and reads past the
# end of a model cut short (a segmentation fault): every cut of a model is
# refused before it reaches XGBoost.


def test_every_cut_of_an_xgboost_model_is_refused_before_xgboost_reads_it() -> None:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_resave

    reader = READERS["xgboost_predict"]
    model = blob_of(reader)
    assert model[:1] == b"{"
    for n in range(len(model)):
        with pytest.raises(RuntimeError, match=r"^xgboost_resave: corrupted model blob \(not an XGBoost UBJSON model: "):
            xgboost_resave(with_blob(reader, model[:n]))
    refused(reader, model[: len(model) // 2], r"corrupted model blob \(not an XGBoost UBJSON model: .*\)$")
    reader.read(with_blob(reader, model))


def test_ubjson_that_overstates_its_lengths_or_nests_without_end_is_refused() -> None:
    from east_py_datascience.xgboost.xgboost_impl import xgboost_resave

    reader = READERS["xgboost_predict"]
    for data, what in (
        (b"", "it does not begin an object"),
        (b"{L\x7f\xff\xff\xff\xff\xff\xff\xff", "a length of 9223372036854775807 at byte 10, where 0 bytes are left"),
        (b"{i\x01a[$d#L\x00\x00\x01\x00\x00\x00\x00\x00}", "a length of 1099511627776 at byte 17, where 1 bytes are left"),
        (b"{i\x01a" + b"[" * 64, r"containers nested deeper than 32 at byte \d+"),
        (b"{i\x01a[$T#i\x05}", r"a typed container without a count, or of values that take no bytes, at byte \d+"),
        (b"{}\x00", "1 bytes after the model"),
    ):
        with pytest.raises(RuntimeError, match=rf"^xgboost_resave: corrupted model blob \(not an XGBoost UBJSON model: {what}\)$"):
            xgboost_resave(with_blob(reader, data))


def test_a_chain_whose_xgboost_model_is_cut_is_refused() -> None:
    reader = READERS["sklearn_regressor_chain_predict_xgboost"]
    r = BlobReader(blob_of(reader), b"E3CHN001", "spec")
    base, n_features, n_targets, order = r.u8(), r.u64(), r.u64(), r.i64_vec()
    children = [r.raw_bytes() for _ in range(n_targets)]
    w = BlobWriter(b"E3CHN001")
    w.u8(base)
    w.u64(n_features)
    w.u64(n_targets)
    w.i64_vec(order)
    w.raw_bytes(children[0][: len(children[0]) // 3])
    for child in children[1:]:
        w.raw_bytes(child)
    refused(reader, w.to_bytes(), r"corrupted model blob \(not an XGBoost UBJSON model: .*\)$")
