#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The model-blob loader refuses what the package does not read, and is the package's only reader of a pickle.

A blob that names a callable outside ``SAVED_GLOBALS`` is refused before the
callable is reached, whatever the pickle protocol or the path to it (a
dotted name through a listed class, ``getattr``, a listed class whose state
holds the callable, a function saved by value); a truncated, empty or
non-pickle blob is refused with the same words. Every refusal reads
``"{function}: this model was saved by an earlier release of
east-py-datascience, whose libraries this one cannot read: train it again
with this release"`` and the reason.

The three places a pickle is read - ``xgboost_resave``, ``lightgbm_resave``
and the causal DML predict functions - each refuse every such blob, and every
blob of a module this release no longer has (a SHAP explainer, a Torch MLP, a
Lightning model, an NGBoost or MAPIE model, and the pickled GP, SciPy,
Sklearn and PyMC models of earlier releases), and a pickle that holds a model
of another kind. A static scan holds the package to those three readers.

This file's process never loads torch: XGBoost and LightGBM load an OpenMP
runtime of their own, and the two do not share a process on every platform
(macOS). The blobs torch wrote are built in a process of their own, and what
the loader makes of a tensor storage is in ``test_torch_state_dict.py``.
"""

from __future__ import annotations

import ast
import collections
import importlib
import os
import pickle
import re
import subprocess
import sys
from collections.abc import Callable
from typing import Any

import cloudpickle
import numpy as np
import pytest
from east import none, variant
from east.types.values import EastBlob
from east_py_datascience._common import deserialize

from tests.blob_payloads import (
    CALLS,
    CallsOnLoad,
    calls_record,
    names,
    naming,
    record_call,
    refusal,
)
from tests.test_saved_globals import PACKAGE_DIR, M, V, X, Y, built, globals_named


@pytest.fixture(autouse=True)
def _no_calls() -> None:
    CALLS.clear()


def _short(text: str) -> bytes:
    data = text.encode()
    return b"\x8c" + bytes([len(data)]) + data  # SHORT_BINUNICODE


def _global(module: str, name: str) -> bytes:
    """A protocol-4 pickle of the module attribute ``module.name`` itself."""
    return b"\x80\x04" + _short(module) + _short(name) + b"\x93."  # STACK_GLOBAL, STOP


FN = "spec_reader"


# ── The loader ──────────────────────────────────────────────────────────────


def test_refuses_a_callable_it_does_not_save_without_calling_it() -> None:
    blob = calls_record("loaded")
    # The plain loader calls it: the assertion below is about something real
    assert pickle.loads(blob) == "loaded"
    assert CALLS == ["loaded"]
    CALLS.clear()

    with pytest.raises(RuntimeError, match=names(FN, record_call.__module__, "record_call")):
        deserialize(EastBlob(blob), FN)
    assert CALLS == []


@pytest.mark.parametrize("protocol", range(pickle.HIGHEST_PROTOCOL + 1))
def test_refuses_it_in_every_pickle_protocol(protocol: int) -> None:
    """``GLOBAL`` (protocols 0 to 3) and ``STACK_GLOBAL`` (4 and 5) reach the same check."""
    blob = calls_record("loaded", protocol)
    assert pickle.loads(blob) == "loaded"
    CALLS.clear()

    with pytest.raises(RuntimeError, match=names(FN, record_call.__module__, "record_call")):
        deserialize(EastBlob(blob), FN)
    assert CALLS == []


def test_refuses_an_instance_built_by_inst() -> None:
    """Protocol 0's ``INST`` names its class through the same check."""
    blob = b"(i" + record_call.__module__.encode() + b"\nrecord_call\n."
    with pytest.raises(RuntimeError, match=names(FN, record_call.__module__, "record_call")):
        deserialize(EastBlob(blob), FN)
    assert CALLS == []


def test_refuses_os_system(tmp_path: Any) -> None:
    made = tmp_path / "made"
    blob = pickle.dumps(CallsOnLoad(os.system, (f"echo > {made}",)))
    with pytest.raises(RuntimeError, match=names(FN, os.system.__module__, "system")):
        deserialize(EastBlob(blob), FN)
    assert not made.exists()


def test_refuses_eval() -> None:
    expression = f"__import__({record_call.__module__!r}, fromlist=['record_call']).record_call('evaluated')"
    blob = pickle.dumps(CallsOnLoad(eval, (expression,)))
    assert pickle.loads(blob) == "evaluated"
    CALLS.clear()

    with pytest.raises(RuntimeError, match=names(FN, "builtins", "eval")):
        deserialize(EastBlob(blob), FN)
    assert CALLS == []


def test_refuses_subprocess_popen(tmp_path: Any) -> None:
    made = tmp_path / "made"
    blob = pickle.dumps(CallsOnLoad(subprocess.Popen, (["touch", str(made)],)))
    with pytest.raises(RuntimeError, match=names(FN, "subprocess", "Popen")):
        deserialize(EastBlob(blob), FN)
    assert not made.exists()


def test_refuses_getattr() -> None:
    """``getattr`` would reach any attribute of anything the blob holds."""
    blob = pickle.dumps(CallsOnLoad(getattr, (collections.OrderedDict, "fromkeys")))
    assert pickle.loads(blob) == collections.OrderedDict.fromkeys
    with pytest.raises(RuntimeError, match=names(FN, "builtins", "getattr")):
        deserialize(EastBlob(blob), FN)


def test_refuses_a_dotted_name_through_a_listed_class() -> None:
    """Protocol 4 resolves a dotted name attribute by attribute: through a listed class to a module's globals."""
    blob = _global("sklearn.preprocessing._label", "LabelEncoder.fit.__globals__")
    assert "__builtins__" in pickle.loads(blob)
    with pytest.raises(RuntimeError, match=names(FN, "sklearn.preprocessing._label", "LabelEncoder.fit.__globals__")):
        deserialize(EastBlob(blob), FN)


def test_refuses_a_callable_in_the_state_of_a_listed_class() -> None:
    """A listed class's state is rebuilt through the same check: the callable it holds is refused."""
    blob = pickle.dumps(collections.OrderedDict(model=CallsOnLoad(record_call, ("nested",))))
    assert pickle.loads(blob)["model"] == "nested"
    CALLS.clear()

    with pytest.raises(RuntimeError, match=names(FN, record_call.__module__, "record_call")):
        deserialize(EastBlob(blob), FN)
    assert CALLS == []

    from sklearn.preprocessing import FunctionTransformer

    transformer = pickle.dumps(FunctionTransformer(func=record_call))
    with pytest.raises(RuntimeError, match=names(FN, record_call.__module__, "record_call")):
        deserialize(EastBlob(transformer), FN)


def test_refuses_a_listed_call_whose_result_is_called() -> None:
    """A reduce chain: what one listed callable returns, called by the next ``REDUCE``."""
    blob = b"\x80\x04" + _short("numpy") + _short("dtype") + b"\x93" + _short("f8") + b"\x85R)R."
    with pytest.raises(RuntimeError, match=refusal(FN, r"TypeError: .*not callable")):
        deserialize(EastBlob(blob), FN)


def test_refuses_a_function_saved_by_value() -> None:
    def closure() -> str:
        return record_call("closure")

    blob = cloudpickle.dumps(closure)
    assert ("cloudpickle.cloudpickle", "_make_function") in globals_named(blob)
    with pytest.raises(RuntimeError, match=refusal(FN, r"it names cloudpickle\.cloudpickle\.\w+, which east-py-datascience does not read")):
        deserialize(EastBlob(blob), FN)
    assert CALLS == []


def test_refuses_a_built_in_type_that_builds_code() -> None:
    from cloudpickle.cloudpickle import _builtin_type

    for kind in ("FunctionType", "CodeType", "MethodType"):
        blob = pickle.dumps(CallsOnLoad(_builtin_type, (kind,)))
        with pytest.raises(RuntimeError, match=names(FN, "cloudpickle.cloudpickle", "_builtin_type")):
            deserialize(EastBlob(blob), FN)


def _causal_blob() -> bytes:
    return bytes(built("causal_dml_y_linear_t_linear_continuous_no_w").blob.value["data"])


def test_refuses_a_truncated_blob() -> None:
    blob = _causal_blob()
    assert type(deserialize(EastBlob(blob), FN)).__name__ == "LinearDML"
    for truncated in (blob[: len(blob) // 2], blob[:-1], blob[:10], blob[:1]):
        with pytest.raises(RuntimeError, match=refusal(FN, r"(UnpicklingError|EOFError): .*")):
            deserialize(EastBlob(truncated), FN)


def test_refuses_an_empty_blob() -> None:
    with pytest.raises(RuntimeError, match=refusal(FN, r"EOFError: .*")):
        deserialize(EastBlob(b""), FN)


def test_refuses_a_blob_that_is_not_a_pickle() -> None:
    for data in (b"not a pickle at all", b'{"model": 1}', b"\x80\x05\x95\xff\xff\xff\xff\xff\xff\xff\x7f\x00"):
        with pytest.raises(RuntimeError, match=refusal(FN, r"\w+: .*")):
            deserialize(EastBlob(data), FN)


# ── The three places a pickle is read ───────────────────────────────────────


def _xgboost(case: str) -> Callable[[bytes], Any]:
    def read(data: bytes) -> Any:
        from east_py_datascience.types import XGBoostModelBlobType
        from east_py_datascience.xgboost.xgboost_impl import xgboost_resave

        fields: dict[str, Any] = {"data": EastBlob(data), "n_features": 3, "categorical_features": none, "categorical_n": none}
        if case == "classifier":
            fields["n_classes"] = 3
        if case == "quantile":
            fields["quantiles"] = V([0.5])
        return xgboost_resave(variant(f"xgboost_{case}", fields, XGBoostModelBlobType))

    return read


def _lightgbm(case: str) -> Callable[[bytes], Any]:
    def read(data: bytes) -> Any:
        from east_py_datascience.lightgbm.lightgbm_impl import lightgbm_resave
        from east_py_datascience.types import LightGBMModelBlobType

        fields: dict[str, Any] = {"data": EastBlob(data), "n_features": 3}
        if case == "classifier":
            fields["n_classes"] = 3
        return lightgbm_resave(variant(f"lightgbm_{case}", fields, LightGBMModelBlobType))

    return read


def _causal(name: str) -> Callable[[bytes], Any]:
    def read(data: bytes) -> Any:
        causal_impl = importlib.import_module("east_py_datascience.causal.causal_impl")
        model = variant(
            "causal_dml",
            {"data": EastBlob(data), "n_features_x": 3, "confidence_level": 0.95},
            causal_impl.CausalDMLModelBlobType,
        )
        return getattr(causal_impl, name)(model, M(X[:5]))

    return read


#: label -> (the function a refusal names, a read of a blob through it)
READERS: dict[str, tuple[str, Callable[[bytes], Any]]] = {
    "xgboost_resave_regressor": ("xgboost_resave", _xgboost("regressor")),
    "xgboost_resave_classifier": ("xgboost_resave", _xgboost("classifier")),
    "xgboost_resave_quantile": ("xgboost_resave", _xgboost("quantile")),
    "lightgbm_resave_regressor": ("lightgbm_resave", _lightgbm("regressor")),
    "lightgbm_resave_classifier": ("lightgbm_resave", _lightgbm("classifier")),
    "causal_dml_effect": ("causal_dml_effect", _causal("causal_dml_effect")),
    "causal_dml_ate": ("causal_dml_ate", _causal("causal_dml_ate")),
}


def _xgboost_model() -> Any:
    import xgboost as xgb

    model = xgb.XGBRegressor(n_estimators=3, max_depth=2)
    model.fit(X, Y)
    return model


def _shap_explainer() -> bytes:
    """What ``shap_kernel_explainer_create`` saved: the KernelExplainer over a model's ``predict``, cloudpickled."""
    import shap

    return cloudpickle.dumps(shap.KernelExplainer(_xgboost_model().predict, X[:5]))


def _written_by_torch(expression: str) -> bytes:
    """The bytes ``expression`` gives, evaluated where ``torch``, ``pickle`` and ``cloudpickle`` are imported, in a Python process of its own."""
    code = f"import pickle, sys, cloudpickle, torch; sys.stdout.buffer.write({expression})"
    return subprocess.run([sys.executable, "-c", code], check=True, capture_output=True).stdout


def _torch_mlp() -> bytes:
    """What ``torch_mlp_train`` saved: the fitted ``nn.Sequential``, cloudpickled."""
    return _written_by_torch("cloudpickle.dumps(torch.nn.Sequential(torch.nn.Linear(3, 4), torch.nn.ReLU(), torch.nn.Linear(4, 1)))")


def _lightning() -> bytes:
    """What ``lightning_train`` saved: ``pickle.dumps({"state_dict", "hparams"})``."""
    return _written_by_torch('pickle.dumps({"state_dict": torch.nn.Linear(3, 1).state_dict(), "hparams": {"input_dim": 3, "output_dim": 1}})')


def _gp() -> bytes:
    from sklearn.gaussian_process import GaussianProcessRegressor

    return cloudpickle.dumps(GaussianProcessRegressor().fit(X[:10], Y[:10]))


def _kde() -> bytes:
    from scipy.stats import gaussian_kde

    return cloudpickle.dumps(gaussian_kde(Y))


def _interpolator() -> bytes:
    from scipy.interpolate import interp1d

    x = np.linspace(0.0, 9.0, 10)
    return cloudpickle.dumps(interp1d(x, np.sin(x), kind="cubic"))


def _gmm() -> bytes:
    from sklearn.mixture import GaussianMixture

    return cloudpickle.dumps(GaussianMixture(2, random_state=0).fit(X))


#: A blob of a module this release no longer has, as the release that had it
#: saved it, and the module whose attribute the refusal names. NGBoost, MAPIE
#: and arviz's InferenceData are not installed: their blobs name their classes
#: as those releases' pickles did.
REMOVED: dict[str, tuple[Callable[[], bytes], str]] = {
    "shap_kernel_explainer": (_shap_explainer, "shap"),
    "torch_mlp": (_torch_mlp, "torch"),
    "lightning": (_lightning, "torch"),
    "ngboost_regressor": (lambda: naming("ngboost.api", "NGBRegressor"), "ngboost"),
    "mapie_split_regressor": (lambda: naming("mapie.regression.regression", "SplitConformalRegressor"), "mapie"),
    "gp_regressor_pickled": (_gp, "sklearn.gaussian_process"),
    "scipy_kde_pickled": (_kde, "scipy"),
    "scipy_interp_1d_pickled": (_interpolator, "scipy"),
    "sklearn_gmm_pickled": (_gmm, "sklearn.mixture"),
    "pymc_trace_pickled": (lambda: naming("arviz.data.inference_data", "InferenceData"), "arviz"),
}


@pytest.fixture(scope="module")
def removed_blobs() -> dict[str, bytes]:
    return {kind: build() for kind, (build, _) in REMOVED.items()}


def _named_pair(message: str, blob: bytes) -> tuple[str, str]:
    """The ``(module, name)`` a refusal names, one of the pairs the blob names."""
    matched = re.search(r"\(it names (.+), which east-py-datascience does not read\)$", message)
    assert matched, message
    pairs = [pair for pair in globals_named(blob) if f"{pair[0]}.{pair[1]}" == matched.group(1)]
    assert len(pairs) == 1, (matched.group(1), sorted(globals_named(blob)))
    return pairs[0]


@pytest.mark.parametrize("reader", sorted(READERS))
@pytest.mark.parametrize("kind", sorted(REMOVED))
def test_a_removed_modules_blob_is_refused(reader: str, kind: str, removed_blobs: dict[str, bytes]) -> None:
    """Refused at its first global, which is the removed module's, before anything of it is built."""
    fn, read = READERS[reader]
    blob = removed_blobs[kind]
    with pytest.raises(RuntimeError, match=refusal(fn, r"it names .+, which east-py-datascience does not read")) as refused:
        read(blob)
    module, _ = _named_pair(str(refused.value), blob)
    assert module == REMOVED[kind][1] or module.startswith(REMOVED[kind][1] + ".")


@pytest.mark.parametrize("reader", sorted(READERS))
@pytest.mark.parametrize("protocol", range(pickle.HIGHEST_PROTOCOL + 1))
def test_a_callable_is_refused_by_every_reader(reader: str, protocol: int) -> None:
    """Never called: a protocol 0 or 1 pickle is not even taken for a pickle by the resave functions."""
    fn, read = READERS[reader]
    with pytest.raises(RuntimeError, match=rf"^{fn}: "):
        read(calls_record("loaded", protocol))
    assert CALLS == []


@pytest.mark.parametrize("reader", sorted(READERS))
def test_a_truncated_or_empty_blob_is_refused_by_every_reader(reader: str) -> None:
    fn, read = READERS[reader]
    for data in (_causal_blob()[:40], cloudpickle.dumps(_xgboost_model())[:40], b"\x80"):
        with pytest.raises(RuntimeError, match=refusal(fn, r"(UnpicklingError|EOFError): .*")):
            read(data)
    with pytest.raises(RuntimeError, match=rf"^{fn}: "):
        read(b"")


#: A pickle another reader reads: what each reader is handed that holds a model of another kind
OTHER_KIND = {
    "xgboost_resave_regressor": ("causal", "a fitted XGBRegressor"),
    "xgboost_resave_classifier": ("lightgbm", "a fitted XGBClassifier and its class labels"),
    "xgboost_resave_quantile": ("causal", "a fitted XGBRegressor per quantile"),
    "lightgbm_resave_regressor": ("xgboost", "a fitted LGBMRegressor"),
    "lightgbm_resave_classifier": ("causal", "a fitted LGBMClassifier"),
    "causal_dml_effect": ("lightgbm", "a fitted LinearDML"),
    "causal_dml_ate": ("xgboost", "a fitted LinearDML"),
}


@pytest.mark.parametrize("reader", sorted(READERS))
def test_a_model_of_another_kind_is_refused(reader: str) -> None:
    fn, read = READERS[reader]
    other, holds = OTHER_KIND[reader]
    data = {
        "causal": _causal_blob,
        "xgboost": lambda: bytes(built("release_1_0_128_xgboost_regressor_none").blob.value["data"]),
        "lightgbm": lambda: bytes(built("release_1_0_128_lightgbm_regressor").blob.value["data"]),
    }[other]()
    with pytest.raises(RuntimeError, match=refusal(fn, re.escape(f"the blob does not hold {holds}"))):
        read(data)


# ── The package reads a pickle in these three places only ───────────────────

#: The modules whose ``load`` / ``loads`` / ``open`` / ``Unpickler`` reads serialised objects
_PICKLE_MODULES = {"pickle", "_pickle", "cloudpickle", "joblib", "dill", "marshal", "shelve", "yaml", "torch", "jit"}


def _dotted(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return f"{_dotted(node.value)}.{node.attr}"
    return "?"


def _keyword_true(call: ast.Call, name: str) -> bool:
    return any(k.arg == name and isinstance(k.value, ast.Constant) and k.value.value is True for k in call.keywords)


def _scan(where: str, source: str, readers: set[tuple[str, str]], forbidden: list[str]) -> None:
    """Add each read of serialised objects in ``source`` to ``readers``, or to ``forbidden`` when it may run code."""
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.ClassDef):
            for base in node.bases:
                if _dotted(base).endswith("Unpickler"):
                    readers.add((where, f"class {node.name}({_dotted(base)})"))
        if not isinstance(node, ast.Call):
            continue
        name = _dotted(node.func)
        head, _, last = name.rpartition(".")
        at = f"{where}:{node.lineno} {name}"
        if name in ("deserialize", "_SavedObjectUnpickler"):
            readers.add((where, name))
        elif name in ("eval", "exec", "compile", "__import__"):
            forbidden.append(at)
        elif last in ("load", "loads", "Unpickler", "open") and head.rpartition(".")[2] in _PICKLE_MODULES:
            if name == "torch.load" and _keyword_true(node, "weights_only"):
                readers.add((where, "torch.load(weights_only=True)"))
            else:
                forbidden.append(at)
        elif last in ("Unpickler", "read_pickle") or (
            last == "load" and head in ("np", "numpy") and _keyword_true(node, "allow_pickle")
        ):
            forbidden.append(at)


def test_a_pickle_is_read_in_three_places_only() -> None:
    """``deserialize`` is the only reader of a pickle, called by the three readers; torch reads weights only."""
    readers: set[tuple[str, str]] = set()
    forbidden: list[str] = []
    for path in sorted(PACKAGE_DIR.rglob("*.py")):
        _scan(path.relative_to(PACKAGE_DIR).as_posix(), path.read_text(), readers, forbidden)
    assert not forbidden, f"readers of serialised objects other than the loader: {forbidden}"
    assert readers == {
        ("_common.py", "class _SavedObjectUnpickler(pickle.Unpickler)"),
        ("_common.py", "_SavedObjectUnpickler"),
        ("xgboost/_blob.py", "deserialize"),
        ("lightgbm/_blob.py", "deserialize"),
        ("causal/causal_impl.py", "deserialize"),
        ("nn/nn_impl.py", "torch.load(weights_only=True)"),
    }


def test_the_scan_finds_every_kind_of_reader() -> None:
    """The scan is about something real: each reader it looks for, it finds."""
    lines = [
        "pickle.loads(b'')", "pickle.Unpickler(f).load()", "cloudpickle.load(f)", "joblib.load(f)",
        "marshal.loads(b'')", "shelve.open('f')", "yaml.load(f)", "torch.load(f)", "torch.load(f, weights_only=False)",
        "torch.jit.load(f)", "np.load(f, allow_pickle=True)", "pandas.read_pickle(f)", "eval('1')", "exec('1')",
        "compile('1', 'f', 'eval')", "__import__('os')",
    ]
    readers: set[tuple[str, str]] = set()
    forbidden: list[str] = []
    _scan("sample.py", "\n".join(lines), readers, forbidden)
    assert len(forbidden) == len(lines)
    _scan("sample.py", "torch.load(f, weights_only=True)\nnp.load(f)\njson.load(f)\nre.compile('x')", readers, forbidden)
    assert readers == {("sample.py", "torch.load(weights_only=True)")}
    assert len(forbidden) == len(lines)
