#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Model blobs an earlier release saved with a function's code in them.

Before this release three save paths stored a function by value - its code,
not its name: the predict function a SHAP ``KernelExplainer`` wraps (a closure
of ``shap_impl._get_predict_fn`` or ``shap_impl._margin_fn``), SciPy's lambda
for an explicit bandwidth inside a ``gaussian_kde``, and shap's
numba-compiled link function inside a ``TreeExplainer``. Rebuilding such a
function means building code from the blob, which
:func:`east_py_datascience._common.deserialize` never does.

The stand-ins here take the place of cloudpickle's (and numba's vendored
cloudpickle's) function rebuilders when a blob names them. The code a blob
holds is kept as data (:class:`CodeArgs`); only the function's module, its
qualified name, the names its code uses and the values it closed over are
read, and the function is replaced by the named object that does the same
thing - this package's
:class:`~east_py_datascience.shap.shap_impl.KernelModelOutput`,
:class:`~east_py_datascience.shap.shap_impl.KernelMargin` and
:class:`~east_py_datascience.scipy.scipy_impl.FixedBandwidth`, a model's own
``predict``, or shap's own link function. A function that is not in
:data:`LEGACY_FUNCTIONS` is refused.
"""

from __future__ import annotations

import functools
from collections.abc import Callable
from typing import Any, NamedTuple

from east_py_datascience._common import load_saved, refused

_SHAP = "east_py_datascience.shap.shap_impl"


class CodeArgs:
    """The arguments a blob gives ``types.CodeType``: kept as data, never built into code.

    cloudpickle saves a code object as ``CodeType(*args)``; on Python 3.11 to
    3.14 ``args`` has 18 entries, ``co_names`` at 8, ``co_qualname`` at 12
    and ``co_freevars`` at 16.
    """

    def __init__(self, *args: Any) -> None:
        if (
            len(args) != 18
            or not isinstance(args[8], tuple)
            or not isinstance(args[12], str)
            or not isinstance(args[16], tuple)
        ):
            raise refused("types", "CodeType")
        self.names: tuple[str, ...] = args[8]
        self.qualname: str = args[12]
        self.freevars: tuple[str, ...] = args[16]


class _Cell:
    """A closure cell a blob fills: it holds the value, and is never a real cell."""

    _EMPTY = object()

    def __init__(self, value: Any = _EMPTY) -> None:
        self.value = value


class _ModuleName:
    """A module a by-value function referred to: named, never imported."""

    def __init__(self, name: str) -> None:
        self.name = name


class _Discarded:
    """A name only a by-value function's globals referred to; its rebuild never reads it."""


class Known(NamedTuple):
    """A function an earlier release saved by value: its free variables and what it is rebuilt as."""

    freevars: tuple[str, ...]
    #: Called with the closed-over values by name; returns the named object.
    build: Callable[..., Any]
    #: The names the function's code uses (``co_names``), given where one
    #: module, qualified name and set of free variables was more than one
    #: function (the lambdas of releases 1.0.1 to 1.0.69).
    names: tuple[str, ...] | None = None


class LegacyFunction:
    """A function an earlier release saved by value, standing in as a named object.

    Called, it calls the object its :class:`Known` entry builds from the
    values the function closed over.
    """

    def __init__(self, module: str, qualname: str, known: Known) -> None:
        self.module = module
        self.qualname = qualname
        self.freevars = known.freevars
        self.build = known.build
        self.closure: dict[str, Any] = {}
        self.target: Callable[..., Any] | None = None

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        if self.target is None:
            raise RuntimeError(f"{self.module}.{self.qualname} was not rebuilt from its model blob")
        return self.target(*args, **kwargs)


def _make_function(code: Any, base_globals: Any, name: Any, argdefs: Any, closure: Any) -> LegacyFunction:
    """cloudpickle's ``_make_function``: a :class:`LegacyFunction` for a known function, never code."""
    if not isinstance(code, CodeArgs) or not isinstance(base_globals, dict):
        raise refused("types", "FunctionType")
    module = base_globals.get("__name__")
    candidates = LEGACY_FUNCTIONS.get((module, code.qualname), ()) if isinstance(module, str) else ()
    matching = [
        known for known in candidates
        if known.freevars == code.freevars and (known.names is None or known.names == code.names)
    ]
    if len(matching) != 1:
        raise refused(str(module), code.qualname)
    return LegacyFunction(str(module), code.qualname, matching[0])


def _function_setstate(function: Any, state: Any) -> None:
    """cloudpickle's ``_function_setstate``: read the closed-over values, build the named object."""
    if not isinstance(function, LegacyFunction) or not isinstance(state, tuple) or len(state) != 2:
        raise refused("types", "FunctionType")
    slotstate = state[1]
    cells = slotstate.get("__closure__") if isinstance(slotstate, dict) else None
    cells = () if cells is None else cells
    if len(cells) != len(function.freevars) or not all(
        isinstance(cell, _Cell) and cell.value is not _Cell._EMPTY for cell in cells
    ):
        raise refused(function.module, function.qualname)
    function.closure = {name: cell.value for name, cell in zip(function.freevars, cells, strict=True)}
    function.target = function.build(**function.closure)


class _NumbaPickled:
    """What numba's ``_unpickle__CustomPickled`` yields: the class and state of a compiled function."""

    def __init__(self, ctor: Any, states: Any) -> None:
        self.ctor = ctor
        self.states = states


class _NumbaDispatcher:
    """Stands in for ``numba.core.registry.CPUDispatcher``: it is never called."""


_NUMBA_DISPATCHER = _NumbaDispatcher()


def _numba_unpickle(serialized: Any) -> _NumbaPickled:
    """numba's ``_unpickle__CustomPickled``: its nested pickle read by the same restricted loader."""
    if not isinstance(serialized, bytes):
        raise refused("numba.core.serialize", "_unpickle__CustomPickled")
    value = load_saved(serialized)
    if not isinstance(value, tuple) or len(value) != 2:
        raise refused("numba.core.serialize", "_unpickle__CustomPickled")
    return _NumbaPickled(value[0], value[1])


def _numba_rebuild(pickled: Any) -> Any:
    """numba's ``custom_rebuild``: a TreeExplainer's link function, as shap's own compiled one."""
    states = pickled.states if isinstance(pickled, _NumbaPickled) else None
    py_func = states.get("py_func") if isinstance(states, dict) else None
    if (
        not isinstance(pickled, _NumbaPickled)
        or pickled.ctor is not _NUMBA_DISPATCHER
        or not isinstance(py_func, LegacyFunction)
        or py_func.module != "shap.links"
        or py_func.target is None
    ):
        raise refused("numba.core.serialize", "custom_rebuild")
    return py_func.target


# ── What each known by-value function is rebuilt as ─────────────────────────


def _prepared(categorical_features: Any, categorical_n: Any) -> Callable[[Any], Any]:
    from east_py_datascience.shap.shap_impl import _encoded

    return functools.partial(
        _encoded,
        categorical_features=categorical_features,
        categorical_n=categorical_n,
        function_name="shap_kernel_explainer",
    )


def _kernel_output(model_type: str) -> Callable[..., Any]:
    """The rebuild of a ``_get_predict_fn`` closure for ``model_type``."""

    def build(model: Any, prepared: Any = None, torch: Any = None) -> Any:
        from east_py_datascience.shap.shap_impl import KernelModelOutput

        encoding = prepared.closure if isinstance(prepared, LegacyFunction) else {}
        return KernelModelOutput(
            model,
            model_type,
            encoding.get("categorical_features"),
            encoding.get("categorical_n"),
        )

    return build


def _model_predict(model: Any) -> Any:
    """The rebuild of ``lambda X: model.predict(X)``: the model's own ``predict``, as releases since save."""
    return model.predict


def _kernel_margin(categorical_features: Any, categorical_n: Any, function_name: Any, model: Any) -> Any:
    from east_py_datascience.shap.shap_impl import KernelMargin

    return KernelMargin(model, categorical_features, categorical_n, function_name)


def _fixed_bandwidth(bw_method: Any) -> Any:
    from east_py_datascience.scipy.scipy_impl import FixedBandwidth

    return FixedBandwidth(bw_method)


def _shap_link(name: str) -> Callable[[], Any]:
    def build() -> Any:
        from east_py_datascience.shap.shap_impl import shap_link

        return shap_link(name)

    return build


#: ``(module, qualified name)`` of a function an earlier release saved by
#: value -> the functions of that name, each with its free variables and rebuild.
LEGACY_FUNCTIONS: dict[tuple[str, str], tuple[Known, ...]] = {
    # Releases 1.0.70 to 1.0.128: the predict closures of a KernelExplainer
    (_SHAP, "_get_predict_fn.<locals>.prepared"): (Known(("categorical_features", "categorical_n"), _prepared),),
    (_SHAP, "_get_predict_fn.<locals>.predict_first_target"): (
        Known(("model",), _kernel_output("regressor_chain")),
    ),
    (_SHAP, "_get_predict_fn.<locals>.predict_point"): (Known(("model", "prepared"), _kernel_output("mapie_split")),),
    (_SHAP, "_get_predict_fn.<locals>.predict_proba"): (
        Known(("model", "prepared"), _kernel_output("mapie_classifier")),
    ),
    (_SHAP, "_get_predict_fn.<locals>.predict_set_size"): (
        Known(("model", "prepared"), _kernel_output("mapie_set_size")),
    ),
    (_SHAP, "_get_predict_fn.<locals>.predict_torch"): (Known(("model", "torch"), _kernel_output("torch_mlp")),),
    (_SHAP, "_get_predict_fn.<locals>.predict_width"): (
        Known(("model", "prepared"), _kernel_output("mapie_interval_width")),
    ),
    (_SHAP, "_margin_fn.<locals>.margin"): (
        Known(("categorical_features", "categorical_n", "function_name", "model"), _kernel_margin),
    ),
    # Releases 1.0.1 to 1.0.69: a torch model's predict closure, and the lambdas
    # over every other model (a RegressorChain's explains its first target). Their
    # MAPIE closures named a module function those releases had and later ones do
    # not, so no release since loads them: they stay refused.
    (_SHAP, "_get_predict_fn.<locals>.predict_fn"): (Known(("model", "torch"), _kernel_output("torch_mlp")),),
    (_SHAP, "_get_predict_fn.<locals>.<lambda>"): (
        Known(("model",), _model_predict, names=("predict",)),
        Known(("model",), _kernel_output("regressor_chain"), names=("predict", "ndim")),
    ),
    # SciPy's own lambda for an explicit bandwidth, and shap's compiled link functions
    ("scipy.stats._kde", "gaussian_kde.set_bandwidth.<locals>.<lambda>"): (Known(("bw_method",), _fixed_bandwidth),),
    ("shap.links", "identity"): (Known((), _shap_link("identity")),),
    ("shap.links", "logit"): (Known((), _shap_link("logit")),),
}


def _rebuilders(module: str) -> dict[tuple[str, str], Any]:
    """The stand-ins for one cloudpickle module's function rebuilders."""
    return {
        (module, "_make_function"): _make_function,
        (module, "_function_setstate"): _function_setstate,
        (module, "_make_empty_cell"): _Cell,
        (module, "_make_cell"): _Cell,
        (module, "subimport"): _ModuleName,
    }


#: The pairs only an earlier release's by-value functions name, each mapped to
#: the stand-in :func:`east_py_datascience._common.deserialize` uses for it.
LEGACY_GLOBALS: dict[tuple[str, str], Any] = {
    **_rebuilders("cloudpickle.cloudpickle"),
    **_rebuilders("numba.cloudpickle.cloudpickle"),
    ("numba.core.serialize", "_unpickle__CustomPickled"): _numba_unpickle,
    ("numba.core.serialize", "custom_rebuild"): _numba_rebuild,
    ("numba.core.registry", "CPUDispatcher"): _NUMBA_DISPATCHER,
    # Read only into a by-value function's globals, which its rebuild ignores
    ("east_py_datascience._common", "quiet_warnings"): _Discarded(),
    (_SHAP, "_encoded"): _Discarded(),
    # (releases 1.0.70 to 1.0.109: the categorical encoding _encoded now wraps)
    ("east_py_datascience._categorical", "apply_categorical"): _Discarded(),
}

__all__ = ["CodeArgs", "Known", "LEGACY_FUNCTIONS", "LEGACY_GLOBALS", "LegacyFunction"]
