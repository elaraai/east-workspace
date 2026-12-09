#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Every checkpoint ``lightning_train`` writes loads as weights only.

``lightning_train`` keeps the best epoch's checkpoint and reads it back with
``load_from_checkpoint(weights_only=True)``: the file holds tensors and plain
values, nothing a weights-only read refuses. Each architecture and output
kind trains here - with masks, group weights, conditions, early stopping and
no validation split - with that read spied on: it is weights-only, and the
model it gives has the state, hyperparameters and predictions an unrestricted
read of the same file gives. A hyperparameter or callback that put anything
else in a checkpoint would fail the training itself. (The compliance corpus
trains with an epoch callback.)
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, NamedTuple

import numpy as np
import pytest
from east import coerce_to, none, some, variant
from east.types.types import ArrayType, BooleanType
from east.types.values import EastVariant

from tests.test_saved_globals import M, V, config

N = 24


class Kind(NamedTuple):
    """One training: its data, architecture and output, the optional inputs and extra config fields."""

    X: np.ndarray
    y: np.ndarray
    architecture: EastVariant
    output: EastVariant
    masks: EastVariant = none
    group_weights: EastVariant = none
    conditions: np.ndarray | None = None
    config: dict[str, Any] = {}


def _architecture(name: str, **fields: Any) -> EastVariant:
    from east_py_datascience.types import LightningArchitectureType

    return variant(name, fields, LightningArchitectureType)


def _output(name: str, **fields: Any) -> EastVariant:
    from east_py_datascience.types import LightningOutputType

    return variant(name, fields or None, LightningOutputType)


def _one_hot(rng: np.random.Generator, n_classes: int, n_blocks: int = 1) -> np.ndarray:
    return np.concatenate([np.eye(n_classes)[rng.integers(0, n_classes, N)] for _ in range(n_blocks)], axis=1)


def _masks(values: list[Any]) -> EastVariant:
    return some(coerce_to(values, ArrayType(ArrayType(ArrayType(BooleanType)))))


def _group_weights(case: str, weights: list[Any]) -> EastVariant:
    from east_py_datascience.types import GroupWeightsType

    return some(coerce_to({"weights": variant(case, weights), "sample_groups": [i % 2 for i in range(N)]}, GroupWeightsType))


def _kinds() -> dict[str, Callable[[], Kind]]:
    rng = np.random.default_rng(0)
    X = rng.normal(size=(N, 3))
    y = X @ np.array([[1.0], [-2.0], [0.5]])
    binary = (rng.random((N, 2)) > 0.5).astype(float)
    binary_inputs = (rng.random((N, 3)) > 0.5).astype(float)
    heads = _one_hot(rng, 3, 2)
    # Temporal: 2 channels x 4 steps, one value per position (binary) or 3 classes (multi_head)
    steps = (rng.random((N, 8)) > 0.5).astype(float)
    step_classes = _one_hot(rng, 3, 8)
    conditions = rng.normal(size=(N, 2))
    mlp = _architecture("mlp", hidden_layers=[4])
    autoencoder = _architecture("autoencoder", encoder_layers=[4], latent_dim=2, decoder_layers=[4])
    two_heads = _output("multi_head", n_heads=2, n_classes_per_head=3, class_weights=none)
    eight_heads = _output("multi_head", n_heads=8, n_classes_per_head=3, class_weights=none)
    binary_out = _output("binary", pos_weight=none)
    temporal = {"n_channels": 2, "sequence_length": 4, "latent_dim": 2}
    return {
        "mlp_regression": lambda: Kind(X, y, mlp, _output("regression")),
        "mlp_regression_two_outputs": lambda: Kind(X, X[:, :2], _architecture("mlp", hidden_layers=[4, 3]), _output("regression")),
        "mlp_binary_pos_weight": lambda: Kind(X, binary, mlp, _output("binary", pos_weight=some(V([2.0, 0.5])))),
        "mlp_binary_masks_group_weights": lambda: Kind(
            X, binary, mlp, binary_out,
            masks=_masks([[[True, i % 3 > 0]] for i in range(N)]),
            group_weights=_group_weights("binary", [[1.0, 2.0], [0.5, 1.0]]),
        ),
        "mlp_multiclass_class_weights": lambda: Kind(
            X, _one_hot(rng, 3), mlp, _output("multiclass", n_classes=3, class_weights=some(V([1.0, 2.0, 0.5])))
        ),
        "mlp_multi_head_class_weights": lambda: Kind(
            X, heads, mlp,
            _output("multi_head", n_heads=2, n_classes_per_head=3, class_weights=some(M([[1.0, 2.0, 0.5], [0.5, 1.0, 1.0]]))),
        ),
        "mlp_multi_head_masks_group_weights": lambda: Kind(
            X, heads, mlp, two_heads,
            masks=_masks([[[True, True, i % 4 > 0]] * 2 for i in range(N)]),
            group_weights=_group_weights("multi_head", [[[1.0, 1.0, 2.0]] * 2, [[0.5, 1.0, 1.0]] * 2]),
        ),
        "autoencoder_regression": lambda: Kind(X, X, autoencoder, _output("regression")),
        "autoencoder_binary": lambda: Kind(binary_inputs, binary_inputs, autoencoder, binary_out),
        "conv1d_binary": lambda: Kind(
            steps, steps,
            _architecture("conv1d", **temporal, conv_channels=[4], kernel_size=3, condition_dim=none), binary_out,
        ),
        "conv1d_multi_head_conditioned": lambda: Kind(
            step_classes, step_classes,
            _architecture("conv1d", **temporal, conv_channels=[4, 3], kernel_size=3, condition_dim=some(2)),
            eight_heads, conditions=conditions,
        ),
        "sequential_lstm_bidirectional_two_layers": lambda: Kind(
            steps, steps,
            _architecture("sequential", **temporal, hidden_size=4, n_layers=2, cell_type=variant("lstm", None),
                          bidirectional=True, condition_dim=none),
            binary_out,
        ),
        "sequential_gru_multi_head_conditioned": lambda: Kind(
            step_classes, step_classes,
            _architecture("sequential", **temporal, hidden_size=4, n_layers=1, cell_type=variant("gru", None),
                          bidirectional=False, condition_dim=some(2)),
            eight_heads, conditions=conditions,
        ),
        "transformer_binary": lambda: Kind(
            steps, steps,
            _architecture("transformer", **temporal, d_model=4, n_attention_heads=2, n_layers=1, d_ff=none,
                          condition_dim=none),
            binary_out,
        ),
        "transformer_multi_head_conditioned": lambda: Kind(
            step_classes, step_classes,
            _architecture("transformer", **temporal, d_model=4, n_attention_heads=2, n_layers=2, d_ff=some(8),
                          condition_dim=some(2)),
            eight_heads, conditions=conditions,
        ),
        "mlp_regression_early_stopped": lambda: Kind(
            X, y, mlp, _output("regression"),
            config={"max_epochs": some(30), "patience": some(1), "learning_rate": some(0.5)},
        ),
        "mlp_regression_one_sample_no_validation": lambda: Kind(X[:1], y[:1], mlp, _output("regression")),
        "mlp_regression_unseeded": lambda: Kind(X, y, mlp, _output("regression"), config={"random_state": none}),
    }


KINDS = _kinds()


@pytest.fixture(autouse=True)
def _lightning_on_cpu(monkeypatch: pytest.MonkeyPatch) -> None:
    """Lightning trains on the CPU, as CI's runners do."""
    monkeypatch.setenv("EAST_LIGHTNING_ACCELERATOR", "cpu")


def _predicted(model: Any, kind: Kind) -> Any:
    import torch

    model.eval()
    with torch.no_grad():
        X = torch.tensor(kind.X, dtype=torch.float32)
        if kind.conditions is None:
            return model.predict_probs_with_masks(X, None)
        return model.predict_probs_with_masks_conditional(X, None, torch.tensor(kind.conditions, dtype=torch.float32))


@pytest.mark.parametrize("label", sorted(KINDS))
def test_checkpoint_loads_weights_only(label: str, monkeypatch: pytest.MonkeyPatch) -> None:
    import torch
    from east_py_datascience.lightning._models import LightningMLP
    from east_py_datascience.lightning.lightning_impl import lightning_train
    from east_py_datascience.types import LightningConfigType

    kind = KINDS[label]()
    original = LightningMLP.load_from_checkpoint
    reads: list[tuple[dict[str, Any], Any, Any]] = []

    def read(path: str, **kwargs: Any) -> Any:
        loaded = original(path, **kwargs)
        reads.append((kwargs, loaded, original(path, weights_only=False)))
        return loaded

    monkeypatch.setattr(LightningMLP, "load_from_checkpoint", read)
    cfg = config(
        LightningConfigType,
        architecture=kind.architecture,
        output=kind.output,
        **({"max_epochs": some(3), "batch_size": some(8), "random_state": some(0)} | kind.config),
    )
    conditions = none if kind.conditions is None else some(M(kind.conditions))
    lightning_train(M(kind.X), M(kind.y), cfg, kind.masks, kind.group_weights, conditions)

    assert len(reads) == 1, f"{label}: the best checkpoint was read {len(reads)} times"
    kwargs, loaded, unrestricted = reads[0]
    assert kwargs == {"weights_only": True}
    assert dict(loaded.hparams) == dict(unrestricted.hparams)
    state, unrestricted_state = loaded.state_dict(), unrestricted.state_dict()
    assert state.keys() == unrestricted_state.keys()
    assert all(torch.equal(state[name], unrestricted_state[name]) for name in state)
    assert torch.equal(_predicted(loaded, kind), _predicted(unrestricted, kind))
