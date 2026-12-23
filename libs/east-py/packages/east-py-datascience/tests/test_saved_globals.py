#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""``SAVED_GLOBALS`` is exactly what the pickles the package reads name.

A pickle is read in three places: ``causal_dml_effect`` / ``causal_dml_ate``
read the EconML estimator ``causal_dml_train`` saves, and ``xgboost_resave`` /
``lightgbm_resave`` read the pickles releases 1.0.1 to 1.0.128 wrote for
XGBoost and LightGBM. Each case below builds one such blob: the estimator is
trained once for every configuration ``causal_dml_train`` accepts (each
nuisance model, or the default, for the outcome and the treatment; a discrete
or continuous treatment; with and without confounders), and the earlier
releases' blobs are built as those releases built them (the estimator fitted
as their train functions fitted it, cloudpickled as their ``serialize`` did),
with and without categorical columns where XGBoost took them.

Each blob is walked with ``pickletools``: every module attribute it names
(``GLOBAL``, ``INST``, and the ``STACK_GLOBAL`` pairs, followed through the
memo) must be in ``SAVED_GLOBALS`` - a missing pair fails with the lines to
paste into ``_saved_globals.py`` - and every pair there must be named by a
blob, or the set lists what nothing saves. Each blob then loads through the
package's loader and gives what the same blob gives loaded with cloudpickle.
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
from typing import Any, NamedTuple

import cloudpickle
import east_py_datascience
import numpy as np
import pytest
from east import coerce_to, equal_for, none, some, variant
from east.types.types import FloatType, IntegerType, VectorType
from east.types.values import EastArray, EastBlob, EastMatrix, EastStruct, EastVariant, EastVector
from east_py_datascience import _common
from east_py_datascience._saved_globals import SAVED_BY_SOME_VERSIONS, SAVED_GLOBALS

PACKAGE_DIR = Path(east_py_datascience.__file__).parent

# ── Data ────────────────────────────────────────────────────────────────────


def _features(n: int = 40, d: int = 3, seed: int = 0) -> np.ndarray:
    return np.random.default_rng(seed).normal(size=(n, d))


X = _features()
Y = X @ np.array([1.0, -2.0, 0.5]) + 0.1 * np.random.default_rng(1).normal(size=40)
Y_CLASS = np.where(np.quantile(Y, 1 / 3) > Y, 1, np.where(np.quantile(Y, 2 / 3) > Y, 2, 5)).astype(np.int64)
# Column 0 holds category codes 0..3
X_CAT = X.copy()
X_CAT[:, 0] = np.arange(40) % 4
# A treatment that follows the first feature, continuous and as 0/1, and two confounders
T_CONTINUOUS = X[:, 0] + 0.1 * np.random.default_rng(2).normal(size=40)
T_DISCRETE = (T_CONTINUOUS > 0).astype(np.float64)
W = _features(40, 2, seed=3)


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


# ── The blobs ───────────────────────────────────────────────────────────────


class Check(NamedTuple):
    """One read of a blob to compare: the function, its arguments and the East type it returns."""

    function: Callable[..., Any]
    args: tuple[Any, ...]
    output: Any


class Built(NamedTuple):
    """A blob as its saver returned it, the saver this package still has (or ``None``), and its reads."""

    saver: str | None
    blob: EastVariant
    checks: list[Check]


CASES: dict[str, Callable[[], Built]] = {}


# The EconML estimators causal_dml_train saves


def _nuisance(tag: str | None) -> EastVariant:
    """A ``model_y`` / ``model_t`` option: ``None`` is the default (a random forest)."""
    from east_py_datascience.causal.causal_impl import CausalNuisanceModelType

    if tag is None:
        return none
    payload = {
        "random_forest": {"n_estimators": some(5), "min_samples_leaf": none, "max_depth": some(3)},
        "gradient_boosting": {"n_estimators": some(5), "learning_rate": none, "max_depth": some(2)},
        "linear": None,
    }[tag]
    return some(variant(tag, payload, CausalNuisanceModelType))


def _dml(model_y: str | None, model_t: str | None, discrete: bool, confounders: bool) -> Callable[[], Built]:
    def build() -> Built:
        from east_py_datascience.causal.causal_impl import (
            CausalATEResultType,
            CausalDMLConfigType,
            causal_dml_ate,
            causal_dml_effect,
            causal_dml_train,
        )

        cfg = config(
            CausalDMLConfigType,
            model_y=_nuisance(model_y),
            model_t=_nuisance(model_t),
            discrete_treatment=some(discrete),
            cv_folds=some(2),
            random_state=some(0),
        )
        treatment = T_DISCRETE if discrete else T_CONTINUOUS
        model = causal_dml_train(V(Y), V(treatment), M(X), some(M(W)) if confounders else none, cfg)
        return Built("causal_dml_train", model, [
            Check(causal_dml_effect, (model, M(X[:5])), VectorType(FloatType)),
            Check(causal_dml_ate, (model, M(X)), CausalATEResultType),
        ])

    return build


def _register_dml_cases() -> None:
    from east_py_datascience.causal.causal_impl import CausalNuisanceModelType

    models = [None, *cases_of(CausalNuisanceModelType)]
    for model_y in models:
        for model_t in models:
            for discrete in (False, True):
                for confounders in (False, True):
                    label = (
                        f"causal_dml_y_{model_y or 'default'}_t_{model_t or 'default'}"
                        f"_{'discrete' if discrete else 'continuous'}_{'w' if confounders else 'no_w'}"
                    )
                    CASES[label] = _dml(model_y, model_t, discrete, confounders)


# The pickles releases 1.0.1 to 1.0.128 wrote for XGBoost and LightGBM: their
# train functions fitted the estimator as below and saved it with
# cloudpickle.dumps - the model, {"model", "classes"} for a classifier,
# {quantile: model} for a quantile model

_CATEGORICAL = {
    "none": (None, None),
    "categorical": ([0], [4]),
    "categorical_inferred": ([0], None),
}


def _xgboost_options(categorical: str) -> tuple[Any, dict[str, Any], dict[str, Any]]:
    """The training matrix, the estimator's parameters and the blob's categorical fields, as those releases set them."""
    from east_py_datascience._categorical import categorical_options, prepare_categorical

    indices, counts = _CATEGORICAL[categorical]
    X_data = X if indices is None else X_CAT
    X_train, indices, enable_categorical = prepare_categorical(X_data, indices, "xgboost_train", categorical_n=counts)
    params = {
        "n_estimators": 5, "max_depth": 2, "learning_rate": 0.3, "min_child_weight": 1, "subsample": 1.0,
        "colsample_bytree": 1.0, "reg_alpha": 0.0, "reg_lambda": 1.0, "gamma": 0.0, "random_state": 0,
        "n_jobs": -1, "enable_categorical": enable_categorical, "max_cat_to_onehot": 4, "max_cat_threshold": 64,
    }
    features, n = categorical_options(indices, counts)
    return X_train, params, {"n_features": 3, "categorical_features": features, "categorical_n": n}


def _earlier_xgboost(kind: str, categorical: str) -> Callable[[], Built]:
    def build() -> Built:
        import xgboost as xgb
        from east_py_datascience.types import XGBoostModelBlobType, XGBoostQuantilePredictResultType
        from east_py_datascience.xgboost.xgboost_impl import (
            xgboost_predict,
            xgboost_predict_proba,
            xgboost_predict_quantile,
            xgboost_resave,
        )

        X_train, params, fields = _xgboost_options(categorical)
        X_test = M((X if _CATEGORICAL[categorical][0] is None else X_CAT)[:5])
        if kind == "regressor":
            model = xgb.XGBRegressor(**params)
            model.fit(X_train, Y)
            saved: Any = model
            predict, output = xgboost_predict, VectorType(FloatType)
        elif kind == "classifier":
            classes, y = np.unique(Y_CLASS, return_inverse=True)
            model = xgb.XGBClassifier(**params, scale_pos_weight=None)
            model.fit(X_train, y)
            saved = {"model": model, "classes": classes}
            fields["n_classes"] = len(classes)
            predict, output = xgboost_predict_proba, xgboost_predict_proba.east_platform_function["output"]
        else:
            saved = {}
            for q in (0.1, 0.5, 0.9):
                saved[q] = xgb.XGBRegressor(objective="reg:quantileerror", quantile_alpha=q, verbosity=0, **params)
                saved[q].fit(X_train, Y)
            fields["quantiles"] = V([0.1, 0.5, 0.9])
            predict, output = xgboost_predict_quantile, XGBoostQuantilePredictResultType
        blob = variant(f"xgboost_{kind}", {"data": EastBlob(cloudpickle.dumps(saved)), **fields}, XGBoostModelBlobType)
        return Built(None, blob, [
            Check(xgboost_resave, (blob,), XGBoostModelBlobType),
            Check(lambda b, x: predict(xgboost_resave(b), x), (blob, X_test), output),
        ])

    return build


def _earlier_lightgbm(kind: str) -> Callable[[], Built]:
    def build() -> Built:
        import lightgbm as lgb
        from east_py_datascience.lightgbm.lightgbm_impl import (
            lightgbm_predict,
            lightgbm_predict_proba,
            lightgbm_resave,
        )
        from east_py_datascience.types import LightGBMModelBlobType

        params = {
            "n_estimators": 5, "max_depth": -1, "learning_rate": 0.1, "num_leaves": 31, "min_child_samples": 5,
            "subsample": 1.0, "colsample_bytree": 1.0, "reg_alpha": 0.0, "reg_lambda": 0.0, "random_state": 0,
            "n_jobs": -1, "verbose": -1,
        }
        if kind == "regressor":
            model = lgb.LGBMRegressor(**params)
            model.fit(X, Y)
            fields: dict[str, Any] = {"n_features": 3}
            predict = lightgbm_predict
        else:
            model = lgb.LGBMClassifier(**params)
            model.fit(X, Y_CLASS)
            fields = {"n_features": 3, "n_classes": 3}
            predict = lightgbm_predict_proba
        blob = variant(f"lightgbm_{kind}", {"data": EastBlob(cloudpickle.dumps(model)), **fields}, LightGBMModelBlobType)
        return Built(None, blob, [
            Check(lightgbm_resave, (blob,), LightGBMModelBlobType),
            Check(lambda b, x: predict(lightgbm_resave(b), x), (blob, M(X[:5])), predict.east_platform_function["output"]),
        ])

    return build


def _register_earlier_cases() -> None:
    for kind in ("regressor", "classifier", "quantile"):
        for categorical in _CATEGORICAL:
            CASES[f"release_1_0_128_xgboost_{kind}_{categorical}"] = _earlier_xgboost(kind, categorical)
    for kind in ("regressor", "classifier"):
        CASES[f"release_1_0_128_lightgbm_{kind}"] = _earlier_lightgbm(kind)


_register_dml_cases()
_register_earlier_cases()


@functools.cache
def built(label: str) -> Built:
    return CASES[label]()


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


def named_by(label: str) -> set[tuple[str, str]]:
    blobs = list(blobs_in(built(label).blob))
    assert blobs, f"{label}: the result holds no blob"
    return set().union(*(globals_named(blob) for blob in blobs))


def _saved_here(pair: tuple[str, str]) -> bool:
    """Whether the installed libraries save ``pair``: every pair but one only other pinned versions save."""
    saved_by = SAVED_BY_SOME_VERSIONS.get(pair)
    return saved_by is None or importlib.metadata.version(saved_by[0]) in saved_by[1]


@pytest.mark.parametrize("label", sorted(CASES))
def test_blob_names_only_saved_globals(label: str) -> None:
    """Every module attribute the blob names is one the loader rebuilds."""
    missing = sorted(pair for pair in named_by(label) if pair not in SAVED_GLOBALS)
    assert not missing, (
        f"{label}: the blob names module attributes SAVED_GLOBALS does not list. "
        "Add these lines to _saved_globals.py:\n"
        + "\n".join(f'    ("{module}", "{attr}"),' for module, attr in missing)
    )


def test_every_listed_pair_is_saved() -> None:
    """Every pair in the set is one a blob names: the set holds nothing that nothing saves.

    A pair only other pinned versions of its library save
    (``SAVED_BY_SOME_VERSIONS``) is held to it where one of those versions is
    installed.
    """
    named = set().union(*(named_by(label) for label in CASES))
    unsaved = sorted(pair for pair in SAVED_GLOBALS if _saved_here(pair) and pair not in named)
    assert not unsaved, (
        "SAVED_GLOBALS lists module attributes no blob the package reads names. "
        "Remove these lines from _saved_globals.py:\n"
        + "\n".join(f'    ("{module}", "{attr}"),' for module, attr in unsaved)
    )


def _load_as_before(blob: Any, fn: str) -> Any:
    return cloudpickle.loads(bytes(blob))


@pytest.mark.parametrize("label", sorted(CASES))
def test_blob_round_trips(label: str, monkeypatch: pytest.MonkeyPatch) -> None:
    """The blob loads through the package's loader and gives what cloudpickle's load of it gives."""
    for check in built(label).checks:
        restored = check.function(*check.args)
        with monkeypatch.context() as m:
            for module_name, module in list(sys.modules.items()):
                if module_name.startswith("east_py_datascience") and getattr(module, "deserialize", None) is _common.deserialize:
                    m.setattr(module, "deserialize", _load_as_before)
            before = check.function(*check.args)
        assert equal_for(check.output)(restored, before), f"{label}: a read differs from cloudpickle's load"


# ── Every saver is trained ──────────────────────────────────────────────────


def _called_names(function: ast.AST) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(function):
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name):
                names.add(node.func.id)
            elif isinstance(node.func, ast.Attribute):
                names.add(node.func.attr)
    return names


def savers() -> set[str]:
    """The functions of the package whose body, or a function of their module it calls, calls ``serialize``."""
    found: set[str] = set()
    for path in PACKAGE_DIR.rglob("*.py"):
        functions = {
            node.name: node for node in ast.parse(path.read_text()).body if isinstance(node, ast.FunctionDef)
        }
        calls = {name: _called_names(node) for name, node in functions.items()}
        saving = {name for name, called in calls.items() if "serialize" in called and name != "serialize"}
        while True:
            more = {name for name, called in calls.items() if called & saving} - saving
            if not more:
                break
            saving |= more
        found |= saving
    return found


def test_every_saver_is_trained() -> None:
    """The cases train every function of the package that saves a pickle."""
    covered = {saver for label in CASES if (saver := built(label).saver) is not None}
    assert covered == savers()


# ── The set itself ──────────────────────────────────────────────────────────

_NO_MODULES = ("os", "posix", "nt", "subprocess", "sys", "importlib", "runpy", "shutil", "socket", "ctypes",
               "pickle", "_pickle", "cloudpickle", "numba", "marshal", "io", "types", "torch")
_NO_PAIRS = {
    ("builtins", "eval"),
    ("builtins", "exec"),
    ("builtins", "compile"),
    ("builtins", "getattr"),
    ("builtins", "setattr"),
    ("builtins", "open"),
    ("builtins", "__import__"),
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


def test_saved_globals_resolve() -> None:
    """Every pair the installed libraries save names an attribute that exists.

    A pair only other pinned versions of its library save (``SAVED_BY_SOME_VERSIONS``)
    is resolved where one of those versions is installed.
    """
    pending = sorted(pair for pair in SAVED_GLOBALS if _saved_here(pair))
    # A pair may need another's import first (sklearn registers its ``_loss``
    # module as it imports): resolve until nothing more resolves
    while pending:
        failed = []
        for pair in pending:
            try:
                _resolve(*pair)
            except (ImportError, AttributeError):
                failed.append(pair)
        if len(failed) == len(pending):
            break
        pending = failed
    assert not pending, f"pairs that name nothing: {pending}"
