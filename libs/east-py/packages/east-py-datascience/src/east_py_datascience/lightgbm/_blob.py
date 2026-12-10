#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The portable LightGBM model blob shared by east-py and east-c.

A blob's ``data`` carries magic ``E3LGB001`` followed by:
  - ``u8 kind``: ``0`` = regressor, ``1`` = classifier
  - ``i64_vec classes``: empty for regressors; sorted integer class labels for classifiers
  - ``bytes model_text``: LightGBM's native UTF-8 text model (``Booster.model_to_string()`` /
    ``LGBM_BoosterSaveModelToString``)

Blobs written by earlier releases (1.0.1 to 1.0.128) are cloudpickled ``LGBMRegressor`` /
``LGBMClassifier`` objects (protocol-2+ pickle begins with ``0x80``). Every runner refuses
them with the same message, naming ``lightgbm_resave`` on the python runner to convert
them once; that read goes through :func:`~east_py_datascience._common.deserialize`, and a
pickle that holds anything but the fitted estimator is refused.
"""

from __future__ import annotations

from typing import Any

import numpy as np
from east.types.values import EastBlob

from east_py_datascience._blob_codec import (
    LEGACY_RETRAIN_MESSAGE,
    BlobReader,
    BlobWriter,
    has_magic,
)
from east_py_datascience._common import deserialize

LGBM_MAGIC = b"E3LGB001"
KIND_REGRESSOR = 0
KIND_CLASSIFIER = 1

LEGACY_MESSAGE = (
    "the model blob is from before the portable LightGBM form (a cloudpickle); "
    "re-save it once with lightgbm_resave on the python runner"
)


def is_legacy_pickle(data: bytes) -> bool:
    """Whether ``data`` is a cloudpickle blob from before the portable LightGBM form."""
    return data[:1] == b"\x80"


def encode_regressor_text(model_text: str) -> EastBlob:
    """Pack a LightGBM regressor's native model string into an ``E3LGB001`` blob."""
    w = BlobWriter(LGBM_MAGIC)
    w.u8(KIND_REGRESSOR)
    w.i64_vec([])
    w.text(model_text)
    return w.to_blob()


def encode_classifier_text(model_text: str, classes: np.ndarray) -> EastBlob:
    """Pack a LightGBM classifier's native model string and class labels into ``E3LGB001``."""
    w = BlobWriter(LGBM_MAGIC)
    w.u8(KIND_CLASSIFIER)
    w.i64_vec(np.asarray(classes, dtype=np.int64))
    w.text(model_text)
    return w.to_blob()


def encode_regressor(model: Any) -> EastBlob:
    """Pack a fitted ``LGBMRegressor`` or ``lgb.Booster`` into ``E3LGB001``."""
    booster = model.booster_ if hasattr(model, "booster_") else model
    return encode_regressor_text(booster.model_to_string())


def encode_classifier(model: Any, classes: np.ndarray | None = None) -> EastBlob:
    """Pack a fitted ``LGBMClassifier`` (or booster + classes) into ``E3LGB001``."""
    booster = model.booster_ if hasattr(model, "booster_") else model
    cls = np.asarray(model.classes_ if classes is None else classes, dtype=np.int64)
    return encode_classifier_text(booster.model_to_string(), cls)


def _pickled(blob: EastBlob, fn: str, legacy: bool, estimator: type) -> Any:
    """The fitted ``estimator`` an earlier release pickled, read only when ``legacy``.

    Every other runner and function refuses a blob without the portable magic
    naming ``lightgbm_resave``; ``lightgbm_resave`` itself refuses one that is
    not a pickle, or a pickle that does not hold the fitted estimator.
    """
    data = bytes(blob)
    if not legacy:
        raise RuntimeError(f"{fn}: {LEGACY_MESSAGE}")
    if not is_legacy_pickle(data):
        raise RuntimeError(f"{fn}: {LEGACY_RETRAIN_MESSAGE}")
    old = deserialize(blob, fn)
    if not isinstance(old, estimator):
        raise RuntimeError(f"{fn}: {LEGACY_RETRAIN_MESSAGE} (the blob does not hold a fitted {estimator.__name__})")
    return old


def _booster(model_text: str, fn: str) -> Any:
    """A LightGBM ``Booster`` from its native model text; refused when LightGBM cannot read it.

    The text is the blob's: LightGBM sizes a prediction's rows by the classes
    the text states and writes as many values a row as the trees an iteration
    it states, past the end of its own buffer when the two disagree, so such a
    text is refused before anything predicts from it.
    """
    import lightgbm as lgb

    booster: Any
    try:
        booster = lgb.Booster(model_str=model_text)
    except Exception as e:  # noqa: BLE001 - LightGBM's own wording is the detail
        raise RuntimeError(f"{fn}: corrupted model blob (LightGBM cannot read its model: {e})") from e
    # The class count LightGBM reports for the text (LGBM_BoosterGetNumClasses),
    # which the python package keeps on the booster and does not expose
    num_class = int(booster._Booster__num_class)
    per_iteration = int(booster.num_model_per_iteration())
    if per_iteration != num_class:
        raise RuntimeError(
            f"{fn}: corrupted model blob (a model of {num_class} classes that grows {per_iteration} trees an iteration)"
        )
    return booster


def load_regressor(blob: EastBlob, fn: str, legacy: bool = False) -> Any:
    """Load a LightGBM ``Booster`` from an ``E3LGB001`` regressor blob."""
    data = bytes(blob)
    if not has_magic(data, LGBM_MAGIC):
        import lightgbm as lgb

        return _pickled(blob, fn, legacy, lgb.LGBMRegressor).booster_

    r = BlobReader(data, LGBM_MAGIC, fn)
    kind = r.u8()
    _classes = r.i64_vec()
    model_text = r.text()
    r.finish()
    if kind != KIND_REGRESSOR:
        raise RuntimeError(f"{fn}: expected a LightGBM regressor blob")
    return _booster(model_text, fn)


def load_classifier(blob: EastBlob, fn: str, legacy: bool = False) -> tuple[Any, np.ndarray]:
    """Load ``(Booster, classes)`` from an ``E3LGB001`` classifier blob."""
    data = bytes(blob)
    if not has_magic(data, LGBM_MAGIC):
        import lightgbm as lgb

        old = _pickled(blob, fn, legacy, lgb.LGBMClassifier)
        return old.booster_, np.asarray(old.classes_, dtype=np.int64)

    r = BlobReader(data, LGBM_MAGIC, fn)
    kind = r.u8()
    classes = r.i64_vec()
    model_text = r.text()
    r.finish()
    if kind != KIND_CLASSIFIER:
        raise RuntimeError(f"{fn}: expected a LightGBM classifier blob")
    return _booster(model_text, fn), classes


__all__ = [
    "LGBM_MAGIC",
    "KIND_REGRESSOR",
    "KIND_CLASSIFIER",
    "LEGACY_MESSAGE",
    "is_legacy_pickle",
    "encode_regressor_text",
    "encode_classifier_text",
    "encode_regressor",
    "encode_classifier",
    "load_regressor",
    "load_classifier",
]
