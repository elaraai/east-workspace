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

from east_py_datascience._blob_codec import LEGACY_RETRAIN_MESSAGE
from east_py_datascience._saved_globals import SAVED_GLOBALS


def serialize(obj: Any) -> EastBlob:
    """Cloudpickle ``obj`` (a fitted estimator) into an East ``Blob``.

    Every module attribute the pickle names must be in :data:`SAVED_GLOBALS`,
    or :func:`deserialize` refuses the blob: save named, importable objects
    only, never a lambda or closure (cloudpickle would store its code).
    """
    import cloudpickle

    return EastBlob(cloudpickle.dumps(obj))


class _Refused(pickle.UnpicklingError):
    """A pickle names a module attribute outside :data:`SAVED_GLOBALS`."""

    def __init__(self, module: str, name: str) -> None:
        super().__init__(f"{module}.{name}")
        self.module = module
        self.name = name


class _SavedObjectUnpickler(pickle.Unpickler):
    """Rebuilds only what this package saves.

    ``find_class`` returns a module attribute only when the exact
    ``(module, name)`` pair is in :data:`SAVED_GLOBALS`, and refuses every
    other before it is imported or called: a dotted name through a listed
    class is another pair, and refused too.
    """

    def find_class(self, module: str, name: str) -> Any:
        if (module, name) in SAVED_GLOBALS:
            return super().find_class(module, name)
        raise _Refused(module, name)


def deserialize(blob: EastBlob | bytes, fn: str) -> Any:
    """Load an object serialised by :func:`serialize`; the package's only reader of a pickle.

    The blob is read by an unpickler that rebuilds only the classes and
    functions this package's savers save, and the pickles earlier releases
    wrote for XGBoost and LightGBM (:data:`SAVED_GLOBALS`): a blob that names
    anything else is refused before it is called.

    Args:
        blob: The pickle.
        fn: The platform function reading it, which the refusal names.

    Raises:
        RuntimeError: ``"{fn}: "`` then
            :data:`~east_py_datascience._blob_codec.LEGACY_RETRAIN_MESSAGE` and
            the reason: the blob names a module attribute this package does
            not read (a model of a module this release no longer has, or of
            libraries it cannot read), or is not a whole pickle.
    """
    try:
        return _SavedObjectUnpickler(io.BytesIO(bytes(blob))).load()
    except _Refused as e:
        raise RuntimeError(
            f"{fn}: {LEGACY_RETRAIN_MESSAGE} (it names {e.module}.{e.name}, which east-py-datascience does not read)"
        ) from e
    except Exception as e:  # noqa: BLE001 - whatever stops the load, the blob is not one this release reads
        raise RuntimeError(f"{fn}: {LEGACY_RETRAIN_MESSAGE} ({type(e).__name__}: {e})") from e


def extra_guard(
    module: str, extra: str, label: str, *, package: str = "east-py-datascience"
) -> Callable[[], None]:
    """Build a module's ``_check_<name>_support()`` guard for an optional extra.

    The ``find_spec`` probe runs once, when the calling module loads (layer 1
    of ``PYTHON_OPTIONAL_DEPS.md``); the returned function is what every
    platform function calls first, raising ``NotImplementedError`` that names
    the extra to install.

    Args:
        module: The importable module the extra provides (``"xgboost"``).
        extra: The extras group in ``pyproject.toml`` (``"google-or"``).
        label: How the message refers to the capability (``"XGBoost"``).
        package: The package whose extra it is, for one that shares this guard.

    Returns:
        A zero-argument guard to call at the top of each implementation.
    """
    available = importlib.util.find_spec(module) is not None
    message = (
        f"{label} support requires the '{extra}' extra. "
        f"Add {package}[{extra}] to your pyproject.toml dependencies."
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


def resolve_torch_device(
    tag: str,
    fn: str,
    *,
    error_cls: type[Exception] = RuntimeError,
) -> tuple[Any, str]:
    """Resolve an ``NnDeviceType`` tag (``cpu`` | ``cuda`` | ``auto``) to ``(torch.device, label)``.

    CUDA is the process's current device, which ``torch.cuda.set_device`` or
    ``CUDA_VISIBLE_DEVICES`` chose, never one pinned here.
    """
    import torch

    has_cuda = bool(torch.cuda.is_available())
    if tag not in ("cpu", "cuda", "auto"):
        raise error_cls(f"{fn}: unsupported device '{tag}'")
    if tag == "cuda" and not has_cuda:
        raise error_cls(f"{fn}: CUDA is not available")
    if tag != "cpu" and has_cuda:
        index = torch.cuda.current_device()
        return torch.device("cuda"), f"cuda:{index} ({torch.cuda.get_device_name(index)})"
    return torch.device("cpu"), f"cpu ({torch.get_num_threads()} threads)"


__all__ = [
    "serialize",
    "deserialize",
    "extra_guard",
    "option_tag",
    "expect_case",
    "quiet_warnings",
    "resolve_torch_device",
]
