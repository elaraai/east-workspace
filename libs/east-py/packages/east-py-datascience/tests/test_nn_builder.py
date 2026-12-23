#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Examples and tests for the strictly East-only Python ``NetBuilder``,
``param_spec`` / ``run_config`` / ``train_config``, and ``NnValueType``
pack/unwrap helpers.

Every network and config is constructed inside an ``@East.function`` body
(compiling cleanly to East IR for both ``east-py`` and ``east-c``) and called
on plain values from Python, demonstrating dynamic ``b.if_`` / ``b.while_`` /
``b.for_`` graph construction, ``with g.block(lb):`` and ``g.at(lb)``,
PyTorch-compatible dot-separated parameter names, ``call(..., prefix="")``,
auto-parameterised layers, and zero-row/zero-col safe matrix unwrapping.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from east import (  # noqa: E402
    ArrayType,
    BooleanType,
    East,
    EastMatrix,
    EastVector,
    FloatType,
    IntegerType,
    MatrixType,
    OptionType,
    StringType,
    StructType,
    coerce_to,
    none,
    some,
    variant,
)
from east.diagnostics import run_east_rules  # noqa: E402
from east.serialization.json import decode_json_for, encode_json_for  # noqa: E402
from east.types.type_of_type import IRType  # noqa: E402
from east_py_datascience.nn import (  # noqa: E402
    NetBuilder,
    NetType,
    NnBatchType,
    NnDeviceType,
    NnEmaType,
    NnParamSpecType,
    NnPrecisionType,
    NnRunConfigType,
    NnTrainConfigType,
    NnTrainResultType,
    NnWeightsType,
    nn_impl,
    nn_init,
    nn_run,
    nn_train,
    pack_bool,
    pack_float,
    pack_float64,
    pack_int,
    param_spec,
    run_config,
    train_config,
    unwrap_bool,
    unwrap_bool_matrix,
    unwrap_bool_vector,
    unwrap_float,
    unwrap_float64,
    unwrap_float64_matrix,
    unwrap_float64_vector,
    unwrap_float_matrix,
    unwrap_float_vector,
    unwrap_int,
    unwrap_int_matrix,
    unwrap_int_vector,
)


def _batch(**fields: object) -> object:
    return coerce_to(fields, NnBatchType)


def _outs(*names: str) -> object:
    return coerce_to(list(names), ArrayType(StringType))


def _np(val: object) -> np.ndarray:
    v = val.value  # type: ignore[attr-defined]
    return v["data"].to_numpy().reshape([int(d) for d in v["shape"]])


def test_net_builder_is_strictly_east_only() -> None:
    """Calling NetBuilder without an East Block fails immediately."""
    with pytest.raises(TypeError, match="strictly East-only"):
        NetBuilder(None)  # type: ignore[arg-type]


def test_east_builder_mlp_init_train_and_run() -> None:
    """Build a 2-layer MLP inside @East.function with dot-separated params, train, and run."""

    @East.function([IntegerType, IntegerType], NetType)
    def build_mlp(b, in_dim, hidden_dim):
        g = NetBuilder(b)
        x = g.input("x", rank=2)
        target = g.input("target", rank=2)
        h = x.linear(in_dim, hidden_dim, name="fc1").silu()
        pred = h.linear(hidden_dim, 1, name="fc2")
        loss = ((pred - target) ** 2).reshape(-1).mean(0)
        mae = abs(pred - target).reshape(-1).mean(0)
        return g.build({"loss": loss, "mae": mae, "pred": pred})

    @East.function([MatrixType(FloatType), MatrixType(FloatType)], NnTrainResultType)
    def fit_mlp(b, xs, ys):
        net = b.const(build_mlp(xs.cols(), 8))
        weights = b.const(nn_init(net, 7))
        batch = b.const({"x": pack_float(xs), "target": pack_float(ys)}, NnBatchType)
        cfg = b.const(
            train_config(
                loss="loss",
                validation="loss",
                metrics={"mae": "mae"},
                lr=0.05,
                epochs=80,
                device="cpu",
            )
        )
        return nn_train(net, weights, [batch], [batch], cfg)

    @East.function([NetType, NnWeightsType, MatrixType(FloatType)], MatrixType(FloatType))
    def infer_mlp(b, net, weights, xs):
        batch = b.const(
            {"x": pack_float(xs), "target": pack_float(East.Matrix.zeros(FloatType, xs.rows(), 1))},
            NnBatchType,
        )
        out = b.const(nn_run(net, weights, batch, ["pred"], run_config(device="cpu")))
        return unwrap_float_matrix(out.get("pred"))

    net = build_mlp(2, 8)
    weights = nn_init(net, 7)
    assert set(weights.keys()) == {"fc1.weight", "fc1.bias", "fc2.weight", "fc2.bias"}

    xs = EastMatrix(FloatType, [[1.0, 0.0], [0.0, 1.0], [1.0, 1.0], [-1.0, 2.0]])
    ys = EastMatrix(FloatType, [[2.0], [-1.0], [1.0], [-4.0]])

    compiled_fit = East.compile(fit_mlp, platform=nn_impl)
    compiled_infer = East.compile(infer_mlp, platform=nn_impl)
    res = compiled_fit(xs, ys)
    assert float(res["history"][-1]["loss"]) < float(res["history"][0]["loss"])
    assert res["history"][-1]["metrics"]["mae"].type == "some"

    pred_mat = compiled_infer(net, res["weights"], xs)
    np.testing.assert_allclose(pred_mat.to_numpy(), ys.to_numpy(), atol=0.15)


def test_east_builder_dynamic_control_flow_while_if_for() -> None:
    """Dynamic architecture inside b.while_, b.if_, and b.for_ with dynamic concat, modules, and runtime bias toggle."""

    @East.function([ArrayType(IntegerType), BooleanType, BooleanType], NetType)
    def build_dynamic(b, dims, use_norm, use_bias):
        g = NetBuilder(b)
        x = g.input("x", 2)
        h = g.let(x)
        skips = b.const(East.new_array(StringType))
        i = b.let(0)
        n = b.const(dims.size() - 1)

        def _while_layer(lb, _l):
            in_d = lb.const(dims.get(i))
            out_d = lb.const(dims.get(i + 1))
            sub = NetBuilder(lb)
            sx = sub.input("x", 2)
            sy = sx.linear(in_d, out_d, name="proj", bias=use_bias).silu()
            mod_name = lb.const(East.str("level_", i), StringType)
            with g.block(lb):
                _ = g.module(mod_name, sub.build({"y": sy}))
                called = g.call(mod_name, {"x": h}, prefix=East.str("layers.", i))
                nxt = called["y"]
                lb.do(skips.push_last(nxt.name))
                lb.assign(h.name, nxt.name)
            lb.assign(i, i + 1)

        b.while_(i < n, _while_layer)

        def _add_norm(tb):
            last_d = tb.const(dims.get(dims.size() - 1))
            normed = h.at(tb).rms_norm(last_d, name="final.norm")
            tb.assign(h.name, normed.name)

        b.if_(use_norm, _add_norm)

        # Also test b.for_ using g.at(fb)
        scales = b.const([0.5, 1.5], ArrayType(FloatType))

        def _for_scale(fb, scale_val, _idx, _l):
            scaled = h.at(fb) * scale_val
            fb.assign(h.name, scaled.name)

        b.for_(scales, _for_scale)

        cat = g.concat(skips, -1)
        return g.build({"y": h, "cat": cat})

    net_a = build_dynamic([3, 4, 5], True, True)
    w_a = nn_init(net_a, 11)
    assert set(w_a.keys()) == {
        "layers.0.proj.weight",
        "layers.0.proj.bias",
        "layers.1.proj.weight",
        "layers.1.proj.bias",
        "final.norm.weight",
    }

    net_b = build_dynamic([3, 4], False, False)
    w_b = nn_init(net_b, 11)
    assert set(w_b.keys()) == {"layers.0.proj.weight"}

    @East.function([], NnRunConfigType)
    def cpu_cfg(_b):
        return run_config(device="cpu")

    out_a = nn_run(
        net_a,
        w_a,
        _batch(x=pack_float(EastMatrix(FloatType, [[1.0, 2.0, 3.0], [-1.0, 0.5, 0.25]]))),
        _outs("y", "cat"),
        cpu_cfg(),
    )
    assert _np(out_a["y"]).shape == (2, 5)
    assert _np(out_a["cat"]).shape == (2, 9)


def test_east_builder_call_empty_prefix_and_auto_param_layers() -> None:
    """call(prefix='') omits any leading dot (top-level & nested), and conv1d/conv2d/group_norm/embedding auto-declare dot-named weights."""

    @East.function([], NetType)
    def build_prefix_cases(b):
        g = NetBuilder(b)
        leaf = NetBuilder(b)
        lx = leaf.input("x", 2)
        ly = lx.linear(2, 2, name="head")
        g = g.module("leaf", leaf.build({"y": ly}))

        outer = NetBuilder(b)
        inner = NetBuilder(b)
        ix = inner.input("x", 2)
        iy = ix.linear(2, 2, name="deep")
        outer = outer.module("inner", inner.build({"y": iy}))
        ox = outer.input("x", 2)
        oy = outer.call("inner", {"x": ox})["y"]  # empty prefix inside outer
        g = g.module("outer", outer.build({"y": oy}))

        x = g.input("x", 2)
        y_flat = g.call("leaf", {"x": x})["y"]  # prefix="" default
        y_nested = g.call("outer", {"x": x}, prefix="enc")["y"]
        return g.build({"y_flat": y_flat, "y_nested": y_nested})

    net_p = build_prefix_cases()
    w_p = nn_init(net_p, 3)
    assert set(w_p.keys()) == {"head.weight", "head.bias", "enc.deep.weight", "enc.deep.bias"}

    @East.function([], NetType)
    def build_layers(b):
        g = NetBuilder(b)
        tok = g.input("tok", 2, dtype="integer")
        emb = tok.embedding(8, 4, name="tok.emb")
        seq = emb.permute([0, 2, 1])  # [B, C=4, L]
        c1 = seq.conv1d(4, 4, 2, name="enc.conv1").group_norm(2, 4, name="enc.gn").silu()
        img = g.input("img", 4)
        c2 = img.conv2d(2, 4, (2, 2), name="vis.conv2").layer_norm(3, name="vis.ln")
        return g.build({"c1": c1, "c2": c2})

    net_l = build_layers()
    w_l = nn_init(net_l, 5)
    assert {
        "tok.emb.weight",
        "enc.conv1.weight",
        "enc.conv1.bias",
        "enc.gn.weight",
        "enc.gn.bias",
        "vis.conv2.weight",
        "vis.conv2.bias",
        "vis.ln.weight",
        "vis.ln.bias",
    }.issubset(set(w_l.keys()))
    # Every node name must be dot-free even when layer names contain dots
    assert all("." not in nd["name"] for nd in net_l["nodes"])

    @East.function([], NnRunConfigType)
    def cpu_cfg(_b):
        return run_config(device="cpu")

    out_l = nn_run(
        net_l,
        w_l,
        _batch(
            tok=pack_int(EastMatrix(IntegerType, [[0, 1, 2, 3]])),
            img=pack_float(EastVector(FloatType, [0.5] * (1 * 2 * 4 * 4)), [1, 2, 4, 4]),
        ),
        _outs("c1", "c2"),
        cpu_cfg(),
    )
    assert _np(out_l["c1"]).shape == (1, 4, 3)
    assert _np(out_l["c2"]).shape == (1, 4, 3, 3)


def test_east_builder_modular_rms_attention_and_call_overrides() -> None:
    """Reusable sub-module with RMSNorm, GQA + sparse key_sets bias, and call overrides."""

    @East.function([], NetType)
    def build_attn_net(b):
        g = NetBuilder(b)

        def build_block(_mb, m):
            x = m.input("x", 2)
            ptr = m.input("ptr", 1, dtype="integer")
            keys = m.input("keys", 1, dtype="integer")
            bias = m.input("bias", 2)
            h = x.rms_norm(8, name="norm")
            q = h.linear(8, 8, name="wq", bias=False)
            k = h.linear(8, 4, name="wk", bias=False)
            v = h.linear(8, 4, name="wv", bias=False)
            att = m.attention(
                q,
                k,
                v,
                heads=4,
                mask=("key_sets", {"ptr": ptr, "keys": keys}),
                bias=bias,
                dropout=("deterministic", 0.1),
            )
            return {"y": x + att.linear(8, 8, name="wo", bias=False).dropout(0.2)}

        g = g.module("block", build_block)
        x = g.input("x", 2)
        ptr = g.input("ptr", 1, dtype="integer")
        keys = g.input("keys", 1, dtype="integer")
        bias = g.input("bias", 2)
        target = g.input("target", 2)

        h = g.call(
            "block",
            {"x": x, "ptr": ptr, "keys": keys, "bias": bias},
            prefix="b0",
            training=False,
            precision="f32",
        ).single()
        pred = h.linear(8, 2, name="head", lr_scale=2.0)
        loss = ((pred - target) ** 2).reshape(-1).mean(0)
        return g.build({"loss": loss, "pred": pred})

    @East.function([], NnTrainConfigType)
    def make_cfg(_b):
        return train_config(
            loss="loss",
            lr=0.01,
            epochs=5,
            grad_accum_steps=1,
            precision="bf16",
            recompute=["block"],
            select="last",
            device="cpu",
        )

    net = build_attn_net()
    w0 = nn_init(net, 11)
    assert "b0.norm.weight" in w0 and "b0.wq.weight" in w0 and "head.weight" in w0
    batch = _batch(
        x=pack_float(EastMatrix(FloatType, np.full((3, 8), 0.5).tolist())),
        ptr=pack_int(EastVector(IntegerType, [0, 2, 3, 3])),
        keys=pack_int(EastVector(IntegerType, [0, 1, 2])),
        bias=pack_float(EastMatrix(FloatType, [[0.1, -np.inf, 0.0, 0.2], [0.0, 0.3, -0.1, 0.0], [-np.inf] * 4])),
        target=pack_float(EastMatrix(FloatType, np.zeros((3, 2)).tolist())),
    )
    res = nn_train(net, w0, coerce_to([batch], ArrayType(NnBatchType)), coerce_to([], ArrayType(NnBatchType)), make_cfg())
    assert int(res["best_epoch"]) == 5
    assert np.isfinite(float(res["history"][-1]["loss"]))
    assert float(res["history"][-1]["loss"]) < float(res["history"][0]["loss"])


def test_east_builder_loop_scatter_and_inits() -> None:
    """Fixed-step loop with scatter_update, shape_of, trunc_normal, and orthogonal params."""

    @East.function([], NetType)
    def build_loop_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        p_tn = g.param("p_tn", [4, 4], init=("trunc_normal", 0.1))
        p_or = g.param("p_or", [4, 4], init=("orthogonal", 1.0))

        def step_body(_mb, m):
            buf = m.input("buf", 2)
            idx = m.input("idx", 1, dtype="integer")
            step = m.input("step", 0, dtype="integer")
            step_f = step.cast("float")
            val = m.broadcast(step_f + 1.0, m.gather(buf, idx))
            return {"buf": m.scatter_update(buf, idx, val)}

        idx = g.range(0, g.shape_of(x, 0))
        loop_out = g.loop(step_body, carried={"buf": x}, inputs={"idx": idx}, step="step", steps=2)
        final = loop_out["buf"]
        return g.build({"final": final, "p_tn": p_tn, "p_or": p_or})

    @East.function([ArrayType(IntegerType)], NnParamSpecType)
    def dynamic_spec(_b, shape):
        return param_spec(shape)

    @East.function([], NnRunConfigType)
    def cpu_cfg(_b):
        return run_config(device="cpu")

    net = build_loop_net()
    w = nn_init(net, 9)
    assert np.all(np.abs(w["p_tn"]["data"].to_numpy()) <= 0.2 + 1e-12)
    q_mat = w["p_or"]["data"].to_numpy().reshape(4, 4)
    np.testing.assert_allclose(q_mat.T @ q_mat, np.eye(4), atol=1e-5)

    out = nn_run(net, w, _batch(x=pack_float(EastMatrix(FloatType, np.zeros((3, 2)).tolist()))), _outs("final"), cpu_cfg())
    np.testing.assert_allclose(_np(out["final"]), np.full((3, 2), 2.0), atol=1e-6)

    spec_2d = dynamic_spec([4, 3])
    assert spec_2d["init"].type == "xavier_uniform" and float(spec_2d["decay"]) == 1.0
    spec_1d = dynamic_spec([4])
    assert spec_1d["init"].type == "zeros" and float(spec_1d["decay"]) == 0.0


def test_pack_unwrap_helpers_and_typed_config_expressions() -> None:
    """Pack/unwrap helpers handle vectors, matrices, scalars, zero-row/zero-col matrices, and typed config expressions."""
    # Eager & traced round-trips
    mf = EastMatrix(FloatType, [[1.0, 2.0, 3.0], [4.0, 5.0, 6.0]])
    pf = pack_float(mf)
    assert unwrap_float(pf)["shape"] == [2, 3]
    np.testing.assert_allclose(unwrap_float_vector(pf).to_numpy(), [1.0, 2.0, 3.0, 4.0, 5.0, 6.0])
    np.testing.assert_allclose(unwrap_float_matrix(pf).to_numpy(), mf.to_numpy())

    pf64 = pack_float64(EastVector(FloatType, [1.5, 2.5, 3.5, 4.5]), [2, 2])
    assert unwrap_float64(pf64)["shape"] == [2, 2]
    np.testing.assert_allclose(unwrap_float64_vector(pf64).to_numpy(), [1.5, 2.5, 3.5, 4.5])
    np.testing.assert_allclose(unwrap_float64_matrix(pf64).to_numpy(), [[1.5, 2.5], [3.5, 4.5]])

    pi = pack_int(EastVector(IntegerType, [10, 20, 30, 40]), [2, 2])
    assert unwrap_int(pi)["shape"] == [2, 2]
    assert list(unwrap_int_vector(pi).to_numpy()) == [10, 20, 30, 40]
    np.testing.assert_array_equal(unwrap_int_matrix(pi).to_numpy(), [[10, 20], [30, 40]])

    pb = pack_bool(EastVector(BooleanType, [True, False, False, True]), [2, 2])
    assert unwrap_bool(pb)["shape"] == [2, 2]
    assert list(unwrap_bool_vector(pb).to_numpy()) == [True, False, False, True]
    np.testing.assert_array_equal(unwrap_bool_matrix(pb).to_numpy(), [[True, False], [False, True]])

    # Scalar packing
    assert unwrap_float(pack_float(3.25))["shape"] == []
    assert unwrap_int(pack_int(7))["shape"] == []
    assert unwrap_bool(pack_bool(True))["shape"] == []

    # Zero-row and zero-col matrices
    z_f = unwrap_float_matrix(pack_float(EastVector.zeros(FloatType, 0), [0, 4]))
    assert (z_f.rows(), z_f.cols()) == (0, 4)
    z_64 = unwrap_float64_matrix(pack_float64(EastVector.zeros(FloatType, 0), [3, 0]))
    assert (z_64.rows(), z_64.cols()) == (3, 0)
    z_i = unwrap_int_matrix(pack_int(EastVector.zeros(IntegerType, 0), [0, 2]))
    assert (z_i.rows(), z_i.cols()) == (0, 2)
    z_b = unwrap_bool_matrix(pack_bool(EastVector.zeros(BooleanType, 0), [2, 0]))
    assert (z_b.rows(), z_b.cols()) == (2, 0)

    # Wrong dtype / wrong rank errors
    with pytest.raises(Exception, match="expected 'float' tensor, got 'integer'"):
        unwrap_float(pack_int(1))
    with pytest.raises(Exception, match="expected rank-2 tensor, got rank 1"):
        unwrap_float_matrix(pack_float(EastVector(FloatType, [1.0, 2.0])))

    # Typed East expressions accepted in run_config and train_config
    @East.function(
        [NnDeviceType, NnPrecisionType, OptionType(FloatType), OptionType(NnEmaType)],
        NnTrainConfigType,
    )
    def build_train_cfg(_b, dev, prec, clip, ema_opt):
        return train_config(
            loss="loss",
            device=dev,
            precision=prec,
            clip_norm=clip,
            ema=ema_opt,
            epochs=4,
        )

    @East.function([NnDeviceType, NnPrecisionType], NnRunConfigType)
    def build_run_cfg(_b, dev, prec):
        return run_config(device=dev, precision=prec, seed=9, training=True)

    tcfg = build_train_cfg(
        variant("cpu", None, NnDeviceType),
        variant("bf16", None, NnPrecisionType),
        some(2.0),
        none,
    )
    assert tcfg["device"].type == "cpu"
    assert tcfg["precision"].type == "bf16"
    assert tcfg["clip_norm"].type == "some" and float(tcfg["clip_norm"].value) == 2.0
    assert tcfg["ema"].type == "none"

    rcfg = build_run_cfg(variant("cuda", None, NnDeviceType), variant("f32", None, NnPrecisionType))
    assert rcfg["device"].type == "cuda" and rcfg["precision"].type == "f32" and rcfg["training"] is True

    # Traced pack_float + unwrap_float_matrix round-trip inside @East.function
    @East.function([MatrixType(FloatType)], MatrixType(FloatType))
    def traced_roundtrip(_b, mat):
        return unwrap_float_matrix(pack_float(mat))

    rt = traced_roundtrip(EastMatrix.zeros(FloatType, 0, 5))
    assert (rt.rows(), rt.cols()) == (0, 5)


def test_east_py_lint_clean_on_net_builder_usage() -> None:
    """east-py lint reports zero diagnostics (no no-python-data-work, etc.) on idiomatic NetBuilder code."""
    sample_source = '''
from east import ArrayType, BooleanType, East, FloatType, IntegerType, MatrixType, OptionType, StringType
from east_py_datascience.nn import (
    NetBuilder,
    NetType,
    NnBatchType,
    NnDeviceType,
    NnPrecisionType,
    NnTrainConfigType,
    nn_init,
    nn_run,
    pack_float,
    param_spec,
    run_config,
    train_config,
    unwrap_float_matrix,
)


@East.function([ArrayType(IntegerType), BooleanType], NetType)
def build_net(b, dims, use_norm):
    g = NetBuilder(b)

    def _res_block(_mb, m):
        bx = m.input("x", 2)
        bh = bx.rms_norm(4, name="norm")
        bq = bh.linear(4, 4, name="q")
        bk = bh.linear(4, 4, name="k")
        return {"y": bx + bq + bk}

    g = g.module("res", _res_block)
    x = g.input("x", 2)
    h = g.let(x)
    skips = b.const(East.new_array(StringType))
    i = b.let(0)
    n = b.const(dims.size() - 1)

    def _step(lb, _l):
        in_d = lb.const(dims.get(i))
        out_d = lb.const(dims.get(i + 1))
        with g.block(lb):
            nxt = h.linear(in_d, out_d, name=East.str("layers.", i)).silu()
            lb.do(skips.push_last(nxt.name))
            lb.assign(h.name, nxt.name)
        lb.assign(i, i + 1)

    b.while_(i < n, _step)
    b.if_(use_norm, lambda tb: tb.assign(h.name, h.at(tb).rms_norm(dims.get(n), name="norm").name))
    cat = g.concat(skips, -1)
    return g.build({"y": h, "cat": cat})


@East.function([MatrixType(FloatType), NnDeviceType, NnPrecisionType], MatrixType(FloatType))
def run_model(b, x_mat, dev, prec):
    net = b.const(build_net([4, 4], True))
    w = b.const(nn_init(net, 0))
    batch = b.const({"x": pack_float(x_mat)}, NnBatchType)
    out = b.const(nn_run(net, w, batch, ["y"], run_config(device=dev, precision=prec)))
    return unwrap_float_matrix(out.get("y"))


@East.function([NnDeviceType, NnPrecisionType, OptionType(FloatType), ArrayType(IntegerType)], NnTrainConfigType)
def make_cfg(b, dev, prec, clip, shape):
    _spec = b.const(param_spec(shape))
    return train_config(loss="loss", device=dev, precision=prec, clip_norm=clip, epochs=5)
'''
    diags = run_east_rules(sample_source, "sample_nn_model.py")
    assert diags == [], [d.format("sample_nn_model.py") for d in diags]
    # Also ensure builder.py itself is lint-clean
    builder_path = Path(__file__).resolve().parents[1] / "src" / "east_py_datascience" / "nn" / "builder.py"
    assert run_east_rules(builder_path.read_text(), str(builder_path)) == []


def _find_east_c() -> tuple[Path, Path] | None:
    env_bin = os.environ.get("EAST_C_BIN")
    env_pkg = os.environ.get("EAST_C_PACKAGE_PATH")
    if env_bin and env_pkg:
        cli, ds_dir = Path(env_bin), Path(env_pkg)
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file() or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    repo_root = Path(__file__).resolve().parents[5]
    for build_dir in ("build-datascience", "build"):
        cli = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-cli" / "east-c"
        ds_dir = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-datascience"
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file() or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    return None


def test_east_builder_runs_identically_on_east_c(tmp_path: Path) -> None:
    """An @East.function using NetBuilder (b.while_, b.if_, call(prefix=''), conv1d, pack/unwrap)
    compiles to pure East IR and produces matching numerical outputs on east-py and east-c."""
    found = _find_east_c()
    if found is None:
        if os.environ.get("EAST_C_INTERCHANGE_REQUIRED") == "1":
            pytest.fail("EAST_C_INTERCHANGE_REQUIRED=1 but east-c + east-c-datascience was not found")
        pytest.skip("east-c with east-c-datascience is not built in this checkout")
    cli, ds_dir = found

    out_type = StructType([
        ("pred", MatrixType(FloatType)),
        ("empty_rows", IntegerType),
        ("final_loss", FloatType),
    ])

    @East.function([], out_type)
    def run_dynamic_pipeline(b):
        g = NetBuilder(b)

        def _conv_head(_mb, m):
            cx = m.input("x", 3)
            cy = cx.conv1d(4, 4, 2, name="conv").group_norm(2, 4, name="gn").silu()
            return {"y": cy.mean(2)}

        g = g.module("head", _conv_head)
        x = g.input("x", 2)
        target = g.input("target", 2)
        dims = b.const([3, 4, 4], ArrayType(IntegerType))
        h = g.let(x)
        i = b.let(0)
        n = b.const(dims.size() - 1)

        def _step(lb, _l):
            in_d = lb.const(dims.get(i))
            out_d = lb.const(dims.get(i + 1))
            with g.block(lb):
                nxt = h.linear(in_d, out_d, name=East.str("layers.", i)).silu()
                lb.assign(h.name, nxt.name)
            lb.assign(i, i + 1)

        b.while_(i < n, _step)
        b.if_(True, lambda tb: tb.assign(h.name, h.at(tb).rms_norm(4, name="norm").name))
        seq = g.concat([h.reshape([2, 4, 1]), h.reshape([2, 4, 1])], 2)
        flat = g.call("head", {"x": seq})["y"]  # prefix="" default
        pred = flat.linear(4, 2, name="out")
        loss = ((pred - target) ** 2).reshape(-1).mean(0)
        net = b.const(g.build({"loss": loss, "pred": pred}))

        xs = b.const(EastMatrix(FloatType, [[1.0, 0.5, -0.25], [-0.5, 1.0, 0.75]]))
        ys = b.const(EastMatrix(FloatType, [[0.5, -0.5], [-0.25, 0.75]]))
        batch = b.const({"x": pack_float(xs), "target": pack_float(ys)}, NnBatchType)
        w0 = b.const(nn_init(net, 13))
        trained = b.const(
            nn_train(
                net,
                w0,
                [batch],
                [],
                train_config(loss="loss", lr=0.02, epochs=3, device="cpu"),
            )
        )
        res = b.const(nn_run(net, trained.weights, batch, ["pred"], run_config(device="cpu")))
        empty_mat = b.const(unwrap_float_matrix(pack_float(East.Vector.zeros(FloatType, 0), [0, 3])))
        return {
            "pred": unwrap_float_matrix(res.get("pred")),
            "empty_rows": empty_mat.rows(),
            "final_loss": trained.history.get(trained.history.size() - 1).loss,
        }

    py_out = East.compile(run_dynamic_pipeline, platform=nn_impl)()

    ir_path = tmp_path / "dynamic_nn.json"
    out_path = tmp_path / "dynamic_nn_out.json"
    ir_path.write_bytes(b'{"ir":' + encode_json_for(IRType)(run_dynamic_pipeline._east_ir) + b',"source_map":{"stacks":[]}}')

    env = dict(os.environ, EAST_C_PACKAGE_PATH=str(ds_dir))
    proc = subprocess.run(
        [str(cli), "run", str(ir_path), "-p", "east-c-datascience", "-o", str(out_path)],
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"east-c failed:\nstdout={proc.stdout}\nstderr={proc.stderr}"
    c_out = decode_json_for(out_type)(out_path.read_bytes())

    assert int(c_out["empty_rows"]) == 0
    assert abs(float(c_out["final_loss"]) - float(py_out["final_loss"])) < 1e-4
    np.testing.assert_allclose(c_out["pred"].to_numpy(), py_out["pred"].to_numpy(), rtol=1e-4, atol=1e-4)
