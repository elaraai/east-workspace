#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Portable PyMC posterior blob (``E3PMC001``) shared by east-py and east-c.

Replaces fragile cloudpickled ArviZ ``DataTree`` objects with a compact
little-endian binary format carrying:
  - model metadata (``model_type``, ``method``, ``include_intercept``,
    ``pooling``, ``n_features``, ``n_targets``, ``n_groups``, ``n_chains``,
    ``n_draws``, ``n_divergences``, ``layer_specs``)
  - each posterior variable's name, shape, and ``(n_chains, n_draws, *shape)``
    float64 draws (or ``(1, 1, n_features, n_targets)`` for L1 fallback).

A model trained on either ``east-py`` (PyMC) or ``east-c`` (C++ NUTS) loads
identically on both runners for prediction, summaries, samples, diagnostics,
and posterior predictive checks.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np
from east.types.values import EastBlob

from east_py_datascience._blob_codec import BlobReader, BlobWriter

PYMC_MAGIC = b"E3PMC001"

MODEL_TYPES = {"regression": 0, "hierarchical": 1, "multi_layer": 2}
ID_TO_MODEL_TYPE = {v: k for k, v in MODEL_TYPES.items()}

METHODS = {"mcmc": 0, "l1_fallback": 1}
ID_TO_METHOD = {v: k for k, v in METHODS.items()}

POOLINGS = {"none": 0, "partial": 1, "full": 2}
ID_TO_POOLING = {v: k for k, v in POOLINGS.items()}


@dataclass
class PortablePyMC:
    """Portable PyMC posterior container."""

    model_type: str
    method: str
    include_intercept: bool
    pooling: str
    n_features: int
    n_targets: int
    n_groups: int
    n_chains: int
    n_draws: int
    n_divergences: int
    layer_specs: list[dict[str, str]] = field(default_factory=list)
    # Ordered dict of var_name -> np.ndarray of shape (chains, draws, *param_shape)
    variables: dict[str, np.ndarray] = field(default_factory=dict)


def encode_pymc_idata(
    idata: Any,
    model_type: str,
    *,
    include_intercept: bool = False,
    pooling: str = "partial",
    n_features: int = 0,
    n_targets: int = 0,
    n_groups: int = 0,
    layer_specs: list[dict[str, str]] | None = None,
) -> EastBlob:
    """Serialize an ArviZ ``DataTree`` / ``InferenceData`` posterior into ``E3PMC001``."""
    n_divergences = 0
    if hasattr(idata, "sample_stats") and "diverging" in idata.sample_stats:
        n_divergences = int(np.asarray(idata.sample_stats["diverging"].values).sum())

    n_chains = int(idata.posterior.sizes["chain"])
    n_draws = int(idata.posterior.sizes["draw"])
    variables: dict[str, np.ndarray] = {}
    for var_name in idata.posterior.data_vars:
        variables[str(var_name)] = np.asarray(idata.posterior[var_name].values, dtype=np.float64)

    return encode_portable_pymc(
        PortablePyMC(
            model_type=model_type,
            method="mcmc",
            include_intercept=include_intercept,
            pooling=pooling,
            n_features=n_features,
            n_targets=n_targets,
            n_groups=n_groups,
            n_chains=n_chains,
            n_draws=n_draws,
            n_divergences=n_divergences,
            layer_specs=list(layer_specs or []),
            variables=variables,
        )
    )


def encode_pymc_l1_fallback(
    layer_specs: list[dict[str, str]],
    coefficients: dict[str, np.ndarray],
) -> EastBlob:
    """Serialize an L1-fallback multi-layer point-estimate model into ``E3PMC001``."""
    variables: dict[str, np.ndarray] = {}
    for name, coef in coefficients.items():
        arr = np.asarray(coef, dtype=np.float64)
        variables[name] = arr[np.newaxis, np.newaxis, ...]
    return encode_portable_pymc(
        PortablePyMC(
            model_type="multi_layer",
            method="l1_fallback",
            include_intercept=False,
            pooling="none",
            n_features=0,
            n_targets=0,
            n_groups=0,
            n_chains=1,
            n_draws=1,
            n_divergences=0,
            layer_specs=list(layer_specs),
            variables=variables,
        )
    )


def encode_portable_pymc(model: PortablePyMC) -> EastBlob:
    """Write a :class:`PortablePyMC` to ``E3PMC001`` binary bytes."""
    w = BlobWriter(PYMC_MAGIC)
    w.u8(MODEL_TYPES[model.model_type])
    w.u8(METHODS[model.method])
    w.u8(1 if model.include_intercept else 0)
    w.u8(POOLINGS[model.pooling])
    w.u64(model.n_features)
    w.u64(model.n_targets)
    w.u64(model.n_groups)
    w.u64(model.n_chains)
    w.u64(model.n_draws)
    w.u64(model.n_divergences)

    w.u64(len(model.layer_specs))
    for spec in model.layer_specs:
        w.text(spec["name"])
        w.text(spec["parameter"])

    w.u64(len(model.variables))
    for name, arr in model.variables.items():
        w.text(name)
        param_shape = list(arr.shape[2:])
        w.i64_vec(param_shape)
        w.f64_vec(arr)
    return w.to_blob()


def decode_pymc(blob: EastBlob | bytes, fn: str) -> PortablePyMC:
    """Deserialize an ``E3PMC001`` blob into a :class:`PortablePyMC`."""
    r = BlobReader(blob, PYMC_MAGIC, fn)
    mt_id = r.u8()
    meth_id = r.u8()
    flags = r.u8()
    pool_id = r.u8()
    if mt_id not in ID_TO_MODEL_TYPE or meth_id not in ID_TO_METHOD or pool_id not in ID_TO_POOLING:
        raise RuntimeError(f"{fn}: corrupted PyMC model blob header")

    n_features = r.u64()
    n_targets = r.u64()
    n_groups = r.u64()
    n_chains = r.u64()
    n_draws = r.u64()
    n_divergences = r.u64()
    if n_chains == 0 or n_draws == 0:
        raise r.corrupt(f"{n_chains} chains of {n_draws} draws")

    n_layers = r.u64()
    layer_specs: list[dict[str, str]] = []
    for _ in range(n_layers):
        lname = r.text()
        pname = r.text()
        layer_specs.append({"name": lname, "parameter": pname})

    n_vars = r.u64()
    variables: dict[str, np.ndarray] = {}
    for _ in range(n_vars):
        name = r.text()
        param_shape = [int(d) for d in r.i64_vec()]
        # A parameter holds at least one value per draw: with an empty dimension
        # the others would be bounded by nothing the blob holds
        if any(d < 1 for d in param_shape):
            raise r.corrupt(f"the posterior variable '{name}' has the shape {param_shape}")
        variables[name] = r.f64_array((n_chains, n_draws, *param_shape), f"the posterior variable '{name}'")
    r.finish()

    return PortablePyMC(
        model_type=ID_TO_MODEL_TYPE[mt_id],
        method=ID_TO_METHOD[meth_id],
        include_intercept=(flags & 1) != 0,
        pooling=ID_TO_POOLING[pool_id],
        n_features=n_features,
        n_targets=n_targets,
        n_groups=n_groups,
        n_chains=n_chains,
        n_draws=n_draws,
        n_divergences=n_divergences,
        layer_specs=layer_specs,
        variables=variables,
    )


__all__ = [
    "PYMC_MAGIC",
    "PortablePyMC",
    "encode_pymc_idata",
    "encode_pymc_l1_fallback",
    "encode_portable_pymc",
    "decode_pymc",
]
