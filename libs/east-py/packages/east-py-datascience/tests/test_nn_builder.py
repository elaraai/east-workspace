#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Examples and tests for the Python ``NetBuilder`` / ``train_config`` / ``run_config`` utilities.

Demonstrates idiomatic Python construction of ``NetType``, ``NnTrainConfigType``,
and ``NnRunConfigType`` values using operator overloading (``+``, ``-``, ``*``,
``/``, ``**``), fluent chaining (``.linear()``, ``.rms_norm()``, ``.silu()``),
reusable sub-modules with per-call ``training``/``precision`` overrides,
loops, and all R31–R44 features.
"""

from __future__ import annotations

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from east import coerce_to, variant  # noqa: E402
from east.types.types import ArrayType, StringType  # noqa: E402
from east_py_datascience.nn import (  # noqa: E402
    NetBuilder,
    NnBatchType,
    nn_init,
    nn_run,
    nn_train,
    param_spec,
    run_config,
    train_config,
)


def _tensor(data: object, dtype: str = "float") -> object:
    arr = np.asarray(data)
    flat = arr.reshape(-1)
    if dtype in ("float", "float64"):
        flat = flat.astype(np.float64)
    elif dtype == "integer":
        flat = flat.astype(np.int64)
    else:
        flat = flat.astype(np.bool_)
    return variant(dtype, {"shape": [int(d) for d in arr.shape], "data": flat})


def _batch(**fields: object) -> object:
    return coerce_to(fields, NnBatchType)


def _outs(*names: str) -> object:
    return coerce_to(list(names), ArrayType(StringType))


def _np(val: object) -> np.ndarray:
    v = val.value  # type: ignore[attr-defined]
    return v["data"].to_numpy().reshape([int(d) for d in v["shape"]])


def test_python_builder_mlp_init_train_and_run() -> None:
    """Example: build a 2-layer MLP with Python operators, train it, and run inference."""
    g = NetBuilder()
    x = g.input("x", rank=2)
    target = g.input("target", rank=2)

    h = x.linear(2, 8, name="fc1").silu()
    pred = h.linear(8, 1, name="fc2")
    loss = ((pred - target) ** 2).reshape(-1).mean(0)
    mae = abs(pred - target).reshape(-1).mean(0)
    net = g.build({"loss": loss, "mae": mae, "pred": pred})

    weights = nn_init(net, 7)
    assert set(weights.keys()) == {"fc1_weight", "fc1_bias", "fc2_weight", "fc2_bias"}

    xs = np.array([[1.0, 0.0], [0.0, 1.0], [1.0, 1.0], [-1.0, 2.0]], dtype=np.float64)
    ys = (2.0 * xs[:, :1] - xs[:, 1:]).astype(np.float64)
    batch = _batch(x=_tensor(xs), target=_tensor(ys))

    cfg = train_config(
        loss="loss",
        validation="loss",
        metrics={"mae": "mae"},
        lr=0.05,
        epochs=80,
        device="cpu",
    )
    res = nn_train(net, weights, coerce_to([batch], ArrayType(NnBatchType)), coerce_to([batch], ArrayType(NnBatchType)), cfg)
    assert float(res["history"][-1]["loss"]) < float(res["history"][0]["loss"])
    assert res["history"][-1]["metrics"]["mae"].type == "some"

    out = nn_run(net, res["weights"], batch, _outs("pred"), run_config(device="cpu"))
    np.testing.assert_allclose(_np(out["pred"]), ys, atol=0.15)


def test_python_builder_modular_rms_attention_and_call_overrides() -> None:
    """Example: reusable sub-module with RMSNorm, GQA + sparse key_sets bias, and call overrides."""
    g = NetBuilder()

    def build_block(m: NetBuilder) -> dict[str, object]:
        x = m.input("x", 2)
        ptr = m.input("ptr", 1, dtype="integer")
        keys = m.input("keys", 1, dtype="integer")
        bias = m.input("bias", 2)
        h = x.rms_norm(8, name="norm")
        q = h.linear(8, 8, name="wq", bias=False)
        k = h.linear(8, 4, name="wk", bias=False)  # GQA: 4 Q heads, 2 KV heads
        v = h.linear(8, 4, name="wv", bias=False)
        att = m.attention(
            q, k, v, heads=4,
            mask=("key_sets", {"ptr": ptr, "keys": keys}),
            bias=bias,
            dropout=("deterministic", 0.1),
        )
        out = x + att.linear(8, 8, name="wo", bias=False).dropout(0.2)
        return {"y": out}

    g.module("block", build_block)

    x = g.input("x", 2)
    ptr = g.input("ptr", 1, dtype="integer")
    keys = g.input("keys", 1, dtype="integer")
    bias = g.input("bias", 2)
    target = g.input("target", 2)

    h = g.call(
        "block", "b0",
        {"x": x, "ptr": ptr, "keys": keys, "bias": bias},
        training=False,
        precision="f32",
    ).single()
    pred = h.linear(8, 2, name="head", lr_scale=2.0)
    loss = ((pred - target) ** 2).reshape(-1).mean(0)
    net = g.build({"loss": loss, "pred": pred})

    w0 = nn_init(net, 11)
    b = _batch(
        x=_tensor(np.ones((3, 8)) * 0.5),
        ptr=_tensor([0, 2, 3, 3], "integer"),
        keys=_tensor([0, 1, 2], "integer"),
        bias=_tensor([[0.1, -np.inf, 0.0, 0.2], [0.0, 0.3, -0.1, 0.0], [-np.inf, -np.inf, -np.inf, -np.inf]]),
        target=_tensor(np.zeros((3, 2))),
    )
    cfg = train_config(
        loss="loss",
        lr=0.01,
        epochs=5,
        grad_accum_steps=1,
        precision="bf16",
        recompute=["block"],
        select="last",
        device="cpu",
    )
    res = nn_train(net, w0, coerce_to([b], ArrayType(NnBatchType)), coerce_to([], ArrayType(NnBatchType)), cfg)
    assert int(res["best_epoch"]) == 5
    assert np.isfinite(float(res["history"][-1]["loss"]))
    assert float(res["history"][-1]["loss"]) < float(res["history"][0]["loss"])


def test_python_builder_loop_scatter_and_inits() -> None:
    """Example: fixed-step loop with scatter_update, shape_of, trunc_normal, and orthogonal params."""
    g = NetBuilder()
    buf0 = g.input("buf", 1)
    vals = g.input("vals", 1)
    g.param("orth", [4, 4], init=("orthogonal", 1.0))
    g.param("tn", [4], init=("trunc_normal", 0.05))

    def step_body(m: NetBuilder) -> dict[str, object]:
        buf = m.input("buf", 1)
        vs = m.input("vals", 1)
        step = m.input("step", 0, dtype="integer")
        idx = step.reshape(1)
        v = m.gather(vs, idx)
        updated = m.scatter_update(buf, idx, v)
        return {"buf": updated}

    loop_out = g.loop(
        body=step_body,
        carried={"buf": buf0},
        inputs={"vals": vals},
        step="step",
        steps=3,
    ).out("buf")
    n = g.shape_of(loop_out, 0)
    net = g.build({"out": loop_out, "n": n})

    w = nn_init(net, 5)
    assert np.max(np.abs(_np(variant("float", w["tn"])))) <= 0.1 + 1e-12
    q = _np(variant("float", w["orth"]))
    np.testing.assert_allclose(q.T @ q, np.eye(4), atol=1e-6)

    b = _batch(buf=_tensor([np.nan, -np.inf, np.nan, 9.0]), vals=_tensor([10.0, 20.0, 30.0]))
    out = nn_run(net, w, b, _outs("out", "n"), run_config(device="cpu"))
    np.testing.assert_allclose(_np(out["out"]), [10.0, 20.0, 30.0, 9.0])
    assert int(_np(out["n"])) == 4


def test_param_spec_and_configs_defaults() -> None:
    """Verify param_spec, run_config, and train_config produce valid defaults."""
    ps_w = param_spec([4, 3])
    assert ps_w["decay"] == 1.0 and ps_w["lr_scale"] == 1.0 and ps_w["init"].type == "xavier_uniform"
    ps_b = param_spec([4])
    assert ps_b["decay"] == 0.0 and ps_b["init"].type == "zeros"
    rc = run_config(precision="bf16", seed=9)
    assert rc["precision"].type == "bf16" and int(rc["seed"]) == 9
    tc = train_config(
        loss="loss",
        schedule=("reduce_on_plateau", {"factor": 0.5, "patience": 3, "min_lr": 1e-5}),
        ema_decay=0.99,
        ema_warmup=True,
    )
    assert tc["schedule"].type == "reduce_on_plateau"
    assert tc["ema"].type == "some"
