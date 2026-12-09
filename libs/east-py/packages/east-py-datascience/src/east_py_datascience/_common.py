#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Helpers shared by every east_py_datascience module.

Blob serialisation, the optional-extra guard, the small East option/variant
readers the implementations use at the boundary, and the warning filter that
keeps chatty ML libraries quiet inside a platform function.
"""

from __future__ import annotations

import importlib.util
import io
import pickle
import warnings
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from east.types.values import EastBlob, EastVariant

from east_py_datascience._saved_globals import SAVED_GLOBALS

#: ``value -> (loader, args)`` for a value to save as ``loader(*args)``, or
#: ``None`` to save it as cloudpickle does.
ByName = Callable[[Any], tuple[Callable[..., Any], tuple[Any, ...]] | None]


def serialize(obj: Any, by_name: ByName | None = None) -> EastBlob:
    """Cloudpickle ``obj`` (a model, explainer, or fitted transformer) into an East ``Blob``.

    Args:
        obj: The object to save.
        by_name: Called for each object cloudpickle saves; where it returns
            ``(loader, args)``, the blob holds a call of ``loader`` - a named
            function of this package - instead of that object's own form. A
            library object that pickles its code (shap's compiled link
            functions) is saved this way.
    """
    import cloudpickle

    if by_name is None:
        return EastBlob(cloudpickle.dumps(obj))
    named_by: ByName = by_name

    class _ByNamePickler(cloudpickle.Pickler):
        def reducer_override(self, value: Any) -> Any:
            named = named_by(value)
            return named if named is not None else super().reducer_override(value)

    buffer = io.BytesIO()
    _ByNamePickler(buffer).dump(obj)
    return EastBlob(buffer.getvalue())


def refused(module: str, name: str) -> RuntimeError:
    """The error a blob that names something outside :data:`SAVED_GLOBALS` raises.

    It names the module attribute. Such a name is most often a class an
    earlier release's libraries had and these no longer save (pymc 5's traces
    named arviz's removed ``InferenceData``), so it says what to do then.
    """
    return RuntimeError(
        f"this model blob names {module}.{name}, which east-py-datascience does not save "
        "(if it is a model saved by an earlier release of east-py-datascience, whose libraries "
        "this one cannot read, train it again with this release)"
    )


def _tensor_storage(data: bytes) -> Any:
    """A torch tensor's storage, from the bytes ``torch.storage._load_from_bytes`` is given.

    torch reads those bytes with ``torch.load(weights_only=False)``; here they
    are read as weights only, so the storage holds tensor data and nothing else.
    """
    import torch

    try:
        return torch.load(io.BytesIO(data), weights_only=True)
    except pickle.UnpicklingError as e:
        raise RuntimeError(
            "this model blob holds tensor storage that does not load as plain weights"
        ) from e


def _builtin_type(name: str) -> Any:
    """cloudpickle's ``_builtin_type``, for the one type this package saves through it.

    A bound method (a fitted model's ``predict``, shap's link ``f``) is saved
    as ``types.MethodType`` of a named function and its object. Every other
    built-in type it could name (``FunctionType``, ``CodeType``, ...) builds
    code: refused, except that an earlier release's blob may hold a
    ``CodeType``, which :mod:`east_py_datascience._legacy_blobs` reads as
    data and never builds.
    """
    import types

    if name == "MethodType":
        return types.MethodType
    if name == "CodeType":
        from east_py_datascience._legacy_blobs import CodeArgs

        return CodeArgs
    raise refused("types", name)


def _replaced_globals() -> dict[tuple[str, str], Any]:
    """The pairs a blob may name that never resolve to the named object itself.

    Each loads nested pickled data or builds code, so a stand-in takes its
    place: torch's storage loader reads weights only, cloudpickle's
    ``_builtin_type`` gives only ``MethodType``, and the rebuilders of a
    function an earlier release saved by value (see
    :mod:`east_py_datascience._legacy_blobs`) return named objects instead.
    """
    from east_py_datascience._legacy_blobs import LEGACY_GLOBALS

    return {
        ("torch.storage", "_load_from_bytes"): _tensor_storage,
        ("cloudpickle.cloudpickle", "_builtin_type"): _builtin_type,
        ("numba.cloudpickle.cloudpickle", "_builtin_type"): _builtin_type,
        **LEGACY_GLOBALS,
    }


class _SavedObjectUnpickler(pickle.Unpickler):
    """Rebuilds only what this package saves.

    ``find_class`` returns a module attribute only when the exact
    ``(module, name)`` pair is in :data:`SAVED_GLOBALS` (or is one of the
    pairs :func:`_replaced_globals` stands in for), and refuses every other.
    """

    def find_class(self, module: str, name: str) -> Any:
        if (module, name) in SAVED_GLOBALS:
            return super().find_class(module, name)
        replacement = _replaced_globals().get((module, name))
        if replacement is not None:
            return replacement
        raise refused(module, name)


def load_saved(data: bytes) -> Any:
    """Unpickle ``data`` with :class:`_SavedObjectUnpickler`; errors are the unpickler's own."""
    return _SavedObjectUnpickler(io.BytesIO(data)).load()


def deserialize(blob: EastBlob | bytes) -> Any:
    """Load an object serialised by :func:`serialize`.

    The blob is read by an unpickler that rebuilds only the classes and
    functions this package's train functions save (:data:`SAVED_GLOBALS`):
    a blob that names anything else is refused before it is called.

    A blob holds the classes of the libraries that saved it: one saved by an
    earlier release whose libraries since moved or removed a class (arviz 1.x
    removed the ``InferenceData`` a PyMC trace of pymc 5 was) does not load.

    Raises:
        RuntimeError: the blob names a module attribute this package does not
            save; or it names a module or class these libraries no longer
            have, or is not a whole pickle, and it says to train the model
            again.
    """
    try:
        return load_saved(bytes(blob))
    except (AttributeError, ImportError, pickle.UnpicklingError) as e:
        raise RuntimeError(
            "this model was saved by an earlier release of east-py-datascience, whose libraries "
            f"this one cannot read ({type(e).__name__}: {e}): train it again with this release"
        ) from e


def extra_guard(module: str, extra: str, label: str) -> Callable[[], None]:
    """Build a module's ``_check_<name>_support()`` guard for an optional extra.

    The ``find_spec`` probe runs once, when the calling module loads (layer 1
    of ``PYTHON_OPTIONAL_DEPS.md``); the returned function is what every
    platform function calls first, raising ``NotImplementedError`` that names
    the extra to install.

    Args:
        module: The importable module the extra provides (``"xgboost"``).
        extra: The extras group in ``pyproject.toml`` (``"google-or"``).
        label: How the message refers to the capability (``"XGBoost"``).

    Returns:
        A zero-argument guard to call at the top of each implementation.
    """
    available = importlib.util.find_spec(module) is not None
    message = (
        f"{label} support requires the '{extra}' extra. "
        f"Add east-py-datascience[{extra}] to your pyproject.toml dependencies."
    )

    def check() -> None:
        if not available:
            raise NotImplementedError(message)

    return check


def option_tag(opt: EastVariant, default: str) -> str:
    """The case name of an ``Option<Variant>`` config field, or ``default`` when it is ``none``."""
    inner = opt.unwrap_or(None)
    return default if inner is None else inner.type


def expect_case(value: EastVariant, tag: str, func_name: str) -> Any:
    """The payload of ``value`` when its case is ``tag``; a named ``RuntimeError`` otherwise.

    The model-blob guard every predict function opens with. The message names
    the platform function and both cases; the spec corpus pins that wording.
    """
    if value.type != tag:
        raise RuntimeError(f"{func_name}: Expected {tag}, got {value.type}")
    return value.value


@contextmanager
def quiet_warnings() -> Iterator[None]:
    """Silence the advisory warnings ML libraries emit on every fit and predict.

    Scoped to the block: ``UserWarning`` (sklearn convergence, xgboost and
    torch notes) and ``FutureWarning`` are dropped, while ``RuntimeWarning``
    and ``DeprecationWarning`` keep Python's default handling so a numerical
    problem or a library deprecation stays visible.
    """
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)
        warnings.simplefilter("ignore", FutureWarning)
        yield


__all__ = [
    "serialize",
    "deserialize",
    "load_saved",
    "refused",
    "extra_guard",
    "option_tag",
    "expect_case",
    "quiet_warnings",
]
