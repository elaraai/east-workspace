#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The XGBoost model blob every runner reads.

A blob's ``data`` is XGBoost's own UBJSON model (``Booster.save_raw("ubj")``),
so a model trained on one runner predicts on the other (east-c-datascience
writes and reads the same bytes). A classifier carries its class labels as
the booster attribute ``east_classes``, a JSON array of integers; a quantile
model is a container of one UBJSON model per quantile: :data:`QUANTILE_MAGIC`,
a little-endian ``u32`` count, then each model's quantile (``f64``), length
(``u64``) and bytes.

Blobs an earlier release wrote are cloudpickle (a protocol-2+ pickle begins
with ``0x80``; UBJSON with ``{``). Every runner refuses one the same way,
naming the conversion: ``xgboost_resave`` reads it — on this runner, which
alone reads a pickle, through :func:`~east_py_datascience._common.deserialize`
— and writes it in the UBJSON form, once. Releases 1.0.1 to 1.0.128 saved a
regressor as the fitted ``XGBRegressor``, a classifier as
``{"model": XGBClassifier, "classes": ndarray}`` and a quantile model as
``{quantile: XGBRegressor}``; a pickle that holds anything else is refused.
"""

from __future__ import annotations

import json
import struct
from typing import Any

import numpy as np
from east.types.values import EastBlob

from east_py_datascience._blob_codec import LEGACY_RETRAIN_MESSAGE
from east_py_datascience._common import deserialize

QUANTILE_MAGIC = b"E3XGBQ01"
"""The first eight bytes of a quantile model blob."""

_HEADER = struct.Struct("<8sI")
_ENTRY = struct.Struct("<dQ")


def is_legacy_pickle(data: bytes) -> bool:
    """Whether ``data`` is a cloudpickle blob from before the UBJSON form."""
    return data[:1] == b"\x80"


LEGACY_MESSAGE = (
    "the model blob is from before the UBJSON form (a cloudpickle); "
    "re-save it once with xgboost_resave on the python runner"
)
"""What every runner says of a pre-UBJSON blob, after the function's name."""


def refuse_legacy(blob: EastBlob, fn: str) -> None:
    """Refuses a cloudpickle blob as every runner refuses it, naming the conversion."""
    if is_legacy_pickle(bytes(blob)):
        raise RuntimeError(f"{fn}: {LEGACY_MESSAGE}")


def booster_blob(model: Any) -> EastBlob:
    """The UBJSON model of a fitted sklearn wrapper or a ``Booster``."""
    import xgboost as xgb

    booster = model if isinstance(model, xgb.Booster) else model.get_booster()
    return EastBlob(bytes(booster.save_raw("ubj")))


def classifier_blob(model: Any, classes: np.ndarray) -> EastBlob:
    """The UBJSON model of a fitted classifier, carrying its class labels."""
    booster = model.get_booster()
    booster.set_attr(east_classes=json.dumps([int(c) for c in classes]))
    return booster_blob(booster)


# ── The UBJSON a blob holds, checked before XGBoost reads it ──────────────────
#
# XGBoost's own reader takes the counts and lengths of a UBJSON document as
# given: an empty buffer aborts the process, and a model cut short reads past
# its end into a count it then allocates. Every document is checked first: one
# object, every length and count held to the bytes that follow it, nothing
# after it, nested no deeper than a model is.

#: The payload size of each UBJSON value marker with no length
_UBJ_FIXED = {b"Z": 0, b"N": 0, b"T": 0, b"F": 0, b"i": 1, b"U": 1, b"C": 1, b"I": 2, b"l": 4, b"d": 4, b"L": 8, b"D": 8}
#: The integer markers a length or count is written with
_UBJ_INTS = {b"i": struct.Struct(">b"), b"U": struct.Struct(">B"), b"I": struct.Struct(">h"),
             b"l": struct.Struct(">i"), b"L": struct.Struct(">q")}
#: Containers nested deeper than this are no model (XGBoost's are a few levels deep)
_UBJ_DEPTH = 32


class _UbjsonError(Exception):
    """The bytes are not one whole UBJSON document: what is wrong with them."""


def _ubj_take(data: bytes, at: int, n: int) -> int:
    if n < 0 or n > len(data) - at:
        raise _UbjsonError(f"a length of {n} at byte {at}, where {len(data) - at} bytes are left")
    return at + n


def _ubj_int(data: bytes, at: int) -> tuple[int, int]:
    """A length or count: an integer marker then its value; the offset after it, and the value."""
    shape = _UBJ_INTS.get(data[at : at + 1])
    if shape is None:
        raise _UbjsonError(f"no integer marker at byte {at}")
    end = _ubj_take(data, at + 1, shape.size)
    return end, int(shape.unpack_from(data, at + 1)[0])


def _ubj_value(data: bytes, at: int, marker: bytes, depth: int) -> int:
    """The offset after a value whose ``marker`` precedes ``at``."""
    if marker in _UBJ_FIXED:
        return _ubj_take(data, at, _UBJ_FIXED[marker])
    if marker in (b"S", b"H"):
        at, n = _ubj_int(data, at)
        return _ubj_take(data, at, n)
    if marker in (b"[", b"{"):
        if depth >= _UBJ_DEPTH:
            raise _UbjsonError(f"containers nested deeper than {_UBJ_DEPTH} at byte {at}")
        return _ubj_container(data, at, marker == b"{", depth + 1)
    raise _UbjsonError(f"the marker {marker!r} at byte {at - 1}")


def _ubj_container(data: bytes, at: int, is_object: bool, depth: int) -> int:
    """The offset after an array or object whose opening marker precedes ``at``."""
    typed: bytes | None = None
    if data[at : at + 1] == b"$":
        typed = data[at + 1 : at + 2]
        at += 2
        if data[at : at + 1] != b"#" or typed in (b"Z", b"N", b"T", b"F"):
            raise _UbjsonError(f"a typed container without a count, or of values that take no bytes, at byte {at}")
    if data[at : at + 1] == b"#":
        at, count = _ubj_int(data, at + 1)
        # Every element takes at least a byte: a count is held to the bytes left
        _ubj_take(data, at, count)
        if typed is not None and not is_object and typed in _UBJ_FIXED:
            return _ubj_take(data, at, count * _UBJ_FIXED[typed])
        for _ in range(count):
            if is_object:
                at, n = _ubj_int(data, at)
                at = _ubj_take(data, at, n)
            if typed is not None:
                at = _ubj_value(data, at, typed, depth)
            else:
                at = _ubj_value(data, _ubj_take(data, at, 1), data[at : at + 1], depth)
        return at
    if typed is not None:
        raise _UbjsonError(f"a typed container without a count at byte {at}")
    close = b"}" if is_object else b"]"
    while True:
        if at >= len(data):
            raise _UbjsonError("a container that is never closed")
        if data[at : at + 1] == close:
            return at + 1
        if is_object:
            at, n = _ubj_int(data, at)
            at = _ubj_take(data, at, n)
        at = _ubj_value(data, _ubj_take(data, at, 1), data[at : at + 1], depth)


def _check_ubjson(data: bytes, fn: str) -> None:
    """Refuses ``data`` unless it is exactly one UBJSON object, every count and length of which it holds."""
    try:
        if data[:1] != b"{":
            raise _UbjsonError("it does not begin an object")
        end = _ubj_container(data, 1, True, 1)
        if end != len(data):
            raise _UbjsonError(f"{len(data) - end} bytes after the model")
    except _UbjsonError as e:
        raise RuntimeError(f"{fn}: corrupted model blob (not an XGBoost UBJSON model: {e})") from None


def _loaded(estimator: Any, data: bytes, fn: str) -> Any:
    """``estimator`` holding the model ``data`` (an sklearn wrapper over the booster)."""
    _check_ubjson(data, fn)
    try:
        estimator.load_model(bytearray(data))
    except Exception as e:  # noqa: BLE001 - XGBoost's own wording is the detail
        raise RuntimeError(f"{fn}: corrupted model blob (XGBoost cannot read its model: {e})") from e
    return estimator


def _not_held(fn: str, holds: str) -> RuntimeError:
    """The refusal of a pickle that does not hold the ``holds`` an earlier release saved."""
    return RuntimeError(f"{fn}: {LEGACY_RETRAIN_MESSAGE} (the blob does not hold {holds})")


def _pickled(blob: EastBlob, fn: str, legacy: bool) -> Any:
    """What a pre-UBJSON blob holds, read by the package's loader; refused unless ``legacy``."""
    if not legacy:
        raise RuntimeError(f"{fn}: {LEGACY_MESSAGE}")
    return deserialize(blob, fn)


def load_regressor(blob: EastBlob, fn: str, legacy: bool = False) -> Any:
    """The fitted regressor a ``xgboost_regressor`` blob holds; a pickle only
    when ``legacy`` (``xgboost_resave``'s read)."""
    import xgboost as xgb

    data = bytes(blob)
    if is_legacy_pickle(data):
        old = _pickled(blob, fn, legacy)
        if not isinstance(old, xgb.XGBRegressor):
            raise _not_held(fn, "a fitted XGBRegressor")
        return old
    return _loaded(xgb.XGBRegressor(), data, fn)


def load_classifier(blob: EastBlob, fn: str, legacy: bool = False) -> tuple[Any, np.ndarray]:
    """The fitted classifier a ``xgboost_classifier`` blob holds, and its class
    labels; a pickle only when ``legacy`` (``xgboost_resave``'s read)."""
    import xgboost as xgb

    data = bytes(blob)
    if is_legacy_pickle(data):
        old = _pickled(blob, fn, legacy)
        if not (
            isinstance(old, dict)
            and isinstance(old.get("model"), xgb.XGBClassifier)
            and isinstance(old.get("classes"), np.ndarray)
        ):
            raise _not_held(fn, "a fitted XGBClassifier and its class labels")
        return old["model"], np.asarray(old["classes"])
    model = _loaded(xgb.XGBClassifier(), data, fn)
    labels = model.get_booster().attr("east_classes")
    if labels is None:
        raise RuntimeError(f"{fn}: the classifier blob carries no class labels")
    try:
        return model, np.asarray(json.loads(labels), dtype=np.int64)
    except (ValueError, TypeError, OverflowError) as e:
        raise RuntimeError(f"{fn}: corrupted model blob (its class labels are not a list of integers)") from e


def quantile_blob(models: dict[float, Any]) -> EastBlob:
    """The container of one UBJSON model per quantile, in ascending order."""
    out = bytearray(_HEADER.pack(QUANTILE_MAGIC, len(models)))
    for q in sorted(models):
        raw = bytes(booster_blob(models[q]))
        out += _ENTRY.pack(float(q), len(raw))
        out += raw
    return EastBlob(bytes(out))


def load_quantiles(blob: EastBlob, fn: str, legacy: bool = False) -> dict[float, Any]:
    """The fitted regressors a ``xgboost_quantile`` blob holds, by quantile; a
    pickle only when ``legacy`` (``xgboost_resave``'s read).

    The container's count and each model's length are held to the bytes the
    blob holds before a model is sliced from it; trailing bytes are refused.
    """
    import xgboost as xgb

    data = bytes(blob)
    if is_legacy_pickle(data):
        old = _pickled(blob, fn, legacy)
        if not (
            isinstance(old, dict)
            and all(isinstance(q, float) and isinstance(m, xgb.XGBRegressor) for q, m in old.items())
        ):
            raise _not_held(fn, "a fitted XGBRegressor per quantile")
        return old
    if data[: len(QUANTILE_MAGIC)] != QUANTILE_MAGIC:
        raise RuntimeError(f"{fn}: the quantile model blob is not one this runner reads")
    if len(data) < _HEADER.size:
        raise RuntimeError(f"{fn}: the quantile model blob is cut short")
    _magic, count = _HEADER.unpack_from(data, 0)
    at = _HEADER.size
    models: dict[float, Any] = {}
    for _ in range(count):
        if len(data) - at < _ENTRY.size:
            raise RuntimeError(f"{fn}: the quantile model blob is cut short")
        q, length = _ENTRY.unpack_from(data, at)
        at += _ENTRY.size
        if length > len(data) - at:
            raise RuntimeError(f"{fn}: the quantile model blob is cut short")
        models[q] = _loaded(xgb.XGBRegressor(), data[at : at + length], fn)
        at += length
    if at != len(data):
        raise RuntimeError(f"{fn}: unexpected trailing bytes in the quantile model blob")
    return models


__all__ = [
    "QUANTILE_MAGIC",
    "LEGACY_MESSAGE",
    "is_legacy_pickle",
    "refuse_legacy",
    "booster_blob",
    "classifier_blob",
    "load_regressor",
    "load_classifier",
    "quantile_blob",
    "load_quantiles",
]
