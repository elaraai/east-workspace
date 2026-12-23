#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""A torch state dict is read as weights only: a blob whose pickle names a global is refused, nothing run.

Neural networks are East data (``nn/``); the one thing of theirs read from
bytes is a torch state dict, ``torch.save``'s pickle, which
``nn_import_torch`` reads with ``torch.load(weights_only=True)``. A state
dict that holds anything but tensors and plain containers - an object whose
``__reduce__`` calls a function - is refused with torch's weights-only
wording, and the function is never called: each payload here has a side
effect that an unrestricted ``torch.load`` of the same bytes makes. The set of
readers is held to ``nn_import_torch`` by a scan of ``nn/``.

The model-blob loader's refusal of a tensor storage is here too, with the
rest that needs torch in its process (``test_model_blob_loader.py`` has none).
"""

from __future__ import annotations

import ast
import io
import os
import pickle
from pathlib import Path
from typing import Any

import pytest
import torch
from east import coerce_to
from east.types.types import DictType, StringType
from east.types.values import EastBlob
from east_py_datascience._common import deserialize
from east_py_datascience.nn import nn_import_torch
from east_py_datascience.nn._plan import NnError

from tests.blob_payloads import CALLS, CallsOnLoad, calls_record, names, record_call
from tests.test_saved_globals import PACKAGE_DIR

NO_NAMES = coerce_to({}, DictType(StringType, StringType))

#: Every function of ``nn/`` that reads a torch state dict, and a read of a blob through it
READERS = {"nn_import_torch": lambda blob: nn_import_torch(blob, NO_NAMES)}


@pytest.fixture(autouse=True)
def _no_calls() -> None:
    CALLS.clear()


def _saved(state: Any) -> bytes:
    buffer = io.BytesIO()
    torch.save(state, buffer)
    return buffer.getvalue()


def _state_with(payload: Any) -> bytes:
    """A state dict of one tensor that also holds ``payload``, as ``torch.save`` writes it."""
    return _saved({"0.weight": torch.ones(2, 3), "0.bias": payload})


def test_a_plain_state_dict_reads_back() -> None:
    weights = nn_import_torch(EastBlob(_saved({"0.weight": torch.ones(2, 3)})), NO_NAMES)
    assert list(weights.keys()) == ["0.weight"]
    assert [int(d) for d in weights["0.weight"]["shape"]] == [2, 3]


@pytest.mark.parametrize("reader", sorted(READERS))
def test_a_state_dict_that_calls_a_function_is_refused_unrun(reader: str) -> None:
    blob = _state_with(CallsOnLoad(record_call, ("loaded",)))
    # torch's unrestricted load of the same bytes calls it
    assert torch.load(io.BytesIO(blob), weights_only=False)["0.bias"] == "loaded"
    assert CALLS == ["loaded"]
    CALLS.clear()

    with pytest.raises(NnError, match=r"^nn_import_torch: the blob is not a torch state dict: .*Weights only load failed"):
        READERS[reader](EastBlob(blob))
    assert CALLS == []


@pytest.mark.parametrize("reader", sorted(READERS))
def test_a_state_dict_that_evaluates_code_is_refused_unrun(reader: str) -> None:
    expression = f"__import__({record_call.__module__!r}, fromlist=['record_call']).record_call('evaluated')"
    blob = _state_with(CallsOnLoad(eval, (expression,)))
    assert torch.load(io.BytesIO(blob), weights_only=False)["0.bias"] == "evaluated"
    CALLS.clear()

    with pytest.raises(NnError, match=r"^nn_import_torch: the blob is not a torch state dict: .*Weights only load failed"):
        READERS[reader](EastBlob(blob))
    assert CALLS == []


@pytest.mark.parametrize("reader", sorted(READERS))
def test_a_state_dict_that_runs_a_command_is_refused_unrun(reader: str, tmp_path: Path) -> None:
    made = tmp_path / "made"
    blob = _state_with(CallsOnLoad(os.system, (f"echo > {made}",)))
    with pytest.raises(NnError, match=r"^nn_import_torch: the blob is not a torch state dict: .*Weights only load failed"):
        READERS[reader](EastBlob(blob))
    assert not made.exists()


@pytest.mark.parametrize("reader", sorted(READERS))
def test_a_model_object_is_refused(reader: str) -> None:
    """A pickled module (what ``torch.save(model)`` writes) names its class: refused, as a Torch MLP of an earlier release is."""
    blob = _saved(torch.nn.Sequential(torch.nn.Linear(3, 1)))
    with pytest.raises(NnError, match=r"^nn_import_torch: the blob is not a torch state dict: .*Weights only load failed"):
        READERS[reader](EastBlob(blob))


def test_the_model_blob_loader_refuses_tensor_storage_with_its_nested_pickle_unread() -> None:
    from torch.storage import _load_from_bytes

    nested = calls_record("nested")
    blob = pickle.dumps(CallsOnLoad(_load_from_bytes, (nested,)))
    # torch's own reader loads the nested bytes in full and calls it
    with pytest.raises(Exception):  # noqa: B017 - torch then rejects the bytes as a file
        pickle.loads(blob)
    assert CALLS == ["nested"]
    CALLS.clear()

    with pytest.raises(RuntimeError, match=names("spec_reader", "torch.storage", "_load_from_bytes")):
        deserialize(EastBlob(blob), "spec_reader")
    assert CALLS == []


def test_readers_are_every_torch_load_of_nn() -> None:
    """``READERS`` is every function of ``nn/`` that calls ``torch.load``, and each passes ``weights_only=True``."""
    found: set[str] = set()
    for path in sorted((PACKAGE_DIR / "nn").rglob("*.py")):
        for function in ast.walk(ast.parse(path.read_text())):
            if not isinstance(function, ast.FunctionDef):
                continue
            for node in ast.walk(function):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "load":
                    assert any(
                        k.arg == "weights_only" and isinstance(k.value, ast.Constant) and k.value.value is True
                        for k in node.keywords
                    ), f"{path.name}:{node.lineno} loads without weights_only=True"
                    found.add(function.name)
    assert found == set(READERS)
