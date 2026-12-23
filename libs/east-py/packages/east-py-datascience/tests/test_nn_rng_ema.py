#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Acceptance tests for #1972: device-native SplitMix64 RNG in ``draw()`` /
``dropout`` / ``random_uniform`` / ``random_normal``, int64 threshold dropout,
``dropout(0.0)`` short-circuit, and frozen parameter bit-identity under EMA.
"""

from __future__ import annotations

import math
import os
import subprocess
import time
from pathlib import Path

import numpy as np
import pytest

torch = pytest.importorskip("torch")

from east import (  # noqa: E402
    ArrayType,
    East,
    EastArray,
    EastStruct,
    EastVariant,
    StringType,
    StructType,
    coerce_to,
    variant,
)
from east.serialization.json import decode_json_for, encode_json_for  # noqa: E402
from east.types.type_of_type import IRType  # noqa: E402
from east_py_datascience.nn import (  # noqa: E402
    NetBuilder,
    NetType,
    NnBatchType,
    NnRunConfigType,
    NnTrainConfigType,
    NnTrainResultType,
    NnValueType,
    NnWeightsType,
    nn_init,
    nn_run,
    nn_train,
    run_config,
    train_config,
)
from east_py_datascience.nn._plan import build_plan  # noqa: E402
from east_py_datascience.nn._torch import (  # noqa: E402
    _GAMMA,
    _SEED_SALT,
    Interpreter,
    _draw_z,
    _dropout_threshold,
    _lsr,
    draw,
    mix64,
    prepare_weights,
)
from east_py_datascience.nn.nn_impl import _decode_weights  # noqa: E402


def _float_val(arr: np.ndarray) -> EastVariant:
    return coerce_to(
        variant("float", {"shape": list(arr.shape), "data": arr.reshape(-1).astype(np.float64)}),
        NnValueType,
    )


def _int_val(arr: np.ndarray) -> EastVariant:
    return coerce_to(
        variant("integer", {"shape": list(arr.shape), "data": arr.reshape(-1).astype(np.int64)}),
        NnValueType,
    )


def _find_east_c() -> tuple[Path, Path] | None:
    env_bin = os.environ.get("EAST_C_BIN")
    env_pkg = os.environ.get("EAST_C_PACKAGE_PATH")
    if env_bin and env_pkg:
        cli, ds_dir = Path(env_bin), Path(env_pkg)
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file()
            or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    repo_root = Path(__file__).resolve().parents[5]
    for build_dir in ("build-datascience", "build"):
        cli = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-cli" / "east-c"
        ds_dir = repo_root / "libs" / "east-c" / build_dir / "packages" / "east-c-datascience"
        if cli.is_file() and (
            (ds_dir / "libeast-c-datascience.so").is_file()
            or (ds_dir / "libeast-c-datascience.dylib").is_file()
        ):
            return cli, ds_dir
    return None


def _run_on_east_c(
    tmp_path: Path,
    tag: str,
    east_fn: object,
    in_type: object,
    in_val: object,
    out_type: object,
) -> object:
    found = _find_east_c()
    if found is None:
        if os.environ.get("EAST_C_INTERCHANGE_REQUIRED") == "1":
            pytest.fail("EAST_C_INTERCHANGE_REQUIRED=1 but east-c + east-c-datascience was not found")
        return None
    cli, ds_dir = found
    ir_path = tmp_path / f"{tag}_ir.json"
    in_path = tmp_path / f"{tag}_in.json"
    out_path = tmp_path / f"{tag}_out.json"
    ir_path.write_bytes(b'{"ir":' + encode_json_for(IRType)(east_fn._east_ir) + b',"source_map":{"stacks":[]}}')  # type: ignore[attr-defined]
    in_path.write_bytes(encode_json_for(in_type)(in_val))
    env = dict(os.environ, EAST_C_PACKAGE_PATH=str(ds_dir))
    proc = subprocess.run(
        [str(cli), "run", str(ir_path), "-i", str(in_path), "-p", "east-c-datascience", "-o", str(out_path)],
        env=env,
        capture_output=True,
        text=True,
    )
    assert proc.returncode == 0, f"east-c failed:\nstdout={proc.stdout}\nstderr={proc.stderr}"
    return decode_json_for(out_type)(out_path.read_bytes())


def _make_run_cfg(
    device: str = "cpu",
    precision: str = "f32",
    seed: int = 42,
    training: bool = True,
) -> EastStruct:
    @East.function([], NnRunConfigType)
    def _mk(_b):
        return run_config(device=device, precision=precision, seed=seed, training=training)

    return _mk()


def _make_train_cfg(
    *,
    loss: str = "loss",
    lr: float = 0.05,
    epochs: int = 20,
    device: str = "cpu",
    ema_decay: float = 0.99,
    ema_warmup: bool = True,
    validation: dict[str, object] | None = None,
    select: str = "last",
) -> EastStruct:
    @East.function([], NnTrainConfigType)
    def _mk(_b):
        return train_config(
            loss=loss,
            lr=lr,
            epochs=epochs,
            device=device,
            ema={"decay": ema_decay, "warmup": ema_warmup},
            validation=validation,
            select=select,
        )

    return _mk()


def _build_rng_probe_net() -> EastStruct:
    @East.function([], NetType)
    def make_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        keys = g.input("keys", 1, "integer")
        return g.build({
            "drop": x.dropout(0.15),
            "drop0": x.dropout(0.0),
            "u_pos": g.random_uniform(x),
            "u_keyed": g.random_uniform(x, keys=keys),
            "n_pos": g.random_normal(x),
            "n_keyed": g.random_normal(x, keys=keys),
        })

    return make_net()


def test_cross_runner_and_cross_device_rng_bit_exactness(tmp_path: Path) -> None:
    """Acceptance tests #1 & #3 (no-op): bit-exact parity of ``dropout(0.15)``,
    ``dropout(0.0)``, and ``random_uniform`` (and spec 1e-6 parity for Box-Muller
    ``random_normal``) across default/explicit keys, ``[4800, 256]`` and ``0``-row
    ``[0, 256]``, across ``east-py`` CPU, ``east-c`` CPU, and CUDA when available."""
    net = _build_rng_probe_net()
    empty_w = coerce_to({}, NnWeightsType)
    exact_names = ("drop", "drop0", "u_pos", "u_keyed")
    normal_names = ("n_pos", "n_keyed")
    out_names = [*exact_names, *normal_names]
    out_names_arr = EastArray(StringType, out_names)
    cfg_cpu = _make_run_cfg(device="cpu", seed=17, training=True)

    # 1a. Large [4800, 256] batch (acceptance shape from #1972) on Python CPU (and CUDA if present)
    rng = np.random.default_rng(1972)
    x_big = rng.normal(size=(4800, 256)).astype(np.float32)
    keys_big = np.arange(4800, dtype=np.int64) * 3 + 7
    batch_big = coerce_to({"x": _float_val(x_big), "keys": _int_val(keys_big)}, NnBatchType)
    py_cpu_big = nn_run(net, empty_w, batch_big, out_names_arr, cfg_cpu)

    # dropout(0.0) returns exact input under training=True
    np.testing.assert_array_equal(
        py_cpu_big["drop0"].value["data"].to_numpy(dtype=np.float64).astype(np.float32),
        x_big.reshape(-1),
    )

    # Cross-device check on CPU vs CUDA when GPU is available
    if torch.cuda.is_available():
        cfg_cuda = _make_run_cfg(device="cuda", seed=17, training=True)
        py_cuda_big = nn_run(net, empty_w, batch_big, out_names_arr, cfg_cuda)
        for name in exact_names:
            cpu_arr = py_cpu_big[name].value["data"].to_numpy(dtype=np.float64)
            cuda_arr = py_cuda_big[name].value["data"].to_numpy(dtype=np.float64)
            np.testing.assert_array_equal(cuda_arr, cpu_arr, err_msg=f"CPU vs CUDA mismatch on {name} [4800, 256]")
        for name in normal_names:
            cpu_arr = py_cpu_big[name].value["data"].to_numpy(dtype=np.float64)
            cuda_arr = py_cuda_big[name].value["data"].to_numpy(dtype=np.float64)
            np.testing.assert_allclose(cuda_arr, cpu_arr, rtol=1e-6, atol=1e-6, err_msg=f"CPU vs CUDA mismatch on {name}")

        # Direct draw() stays on CUDA without CPU round-trip and matches CPU (bit-exact uniform, 1e-12 f64 normal)
        k_cpu = torch.tensor(keys_big, dtype=torch.int64, device="cpu")
        k_gpu = k_cpu.to("cuda")
        d_u_cpu = draw(123456789, k_cpu, 256, False, device="cpu")
        d_u_gpu = draw(123456789, k_gpu, 256, False, device="cuda")
        assert d_u_gpu.device.type == "cuda"
        assert torch.equal(d_u_gpu.cpu(), d_u_cpu)

        d_n_cpu = draw(123456789, k_cpu, 256, True, device="cpu")
        d_n_gpu = draw(123456789, k_gpu, 256, True, device="cuda")
        assert d_n_gpu.device.type == "cuda"
        assert torch.allclose(d_n_gpu.cpu(), d_n_cpu, rtol=1e-12, atol=1e-12)

    # 1b. Zero-row [0, 256] edge case
    batch_empty = coerce_to(
        {
            "x": _float_val(np.zeros((0, 256), dtype=np.float32)),
            "keys": _int_val(np.zeros((0,), dtype=np.int64)),
        },
        NnBatchType,
    )
    py_cpu_empty = nn_run(net, empty_w, batch_empty, out_names_arr, cfg_cpu)
    for name in out_names:
        assert list(py_cpu_empty[name].value["shape"]) == [0, 256]
        assert len(py_cpu_empty[name].value["data"]) == 0
    if torch.cuda.is_available():
        cfg_cuda = _make_run_cfg(device="cuda", seed=17, training=True)
        py_cuda_empty = nn_run(net, empty_w, batch_empty, out_names_arr, cfg_cuda)
        for name in out_names:
            assert list(py_cuda_empty[name].value["shape"]) == [0, 256]
            assert len(py_cuda_empty[name].value["data"]) == 0

    # 1c. Cross-runner parity: east-py vs east-c on CPU (both non-empty and 0-row)
    x_med = rng.normal(size=(64, 32)).astype(np.float32)
    keys_med = np.arange(64, dtype=np.int64) * 5 + 11
    batch_med = coerce_to({"x": _float_val(x_med), "keys": _int_val(keys_med)}, NnBatchType)
    py_cpu_med = nn_run(net, empty_w, batch_med, out_names_arr, cfg_cpu)

    in_type = StructType([
        ("batch", NnBatchType),
        ("empty_batch", NnBatchType),
    ])
    out_type = StructType([
        ("med", NnBatchType),
        ("empty", NnBatchType),
    ])

    @East.function([in_type], out_type)
    def run_both(b, inp):
        g = NetBuilder(b)
        x = g.input("x", 2)
        keys = g.input("keys", 1, "integer")
        m_net = b.const(
            g.build({
                "drop": x.dropout(0.15),
                "drop0": x.dropout(0.0),
                "u_pos": g.random_uniform(x),
                "u_keyed": g.random_uniform(x, keys=keys),
                "n_pos": g.random_normal(x),
                "n_keyed": g.random_normal(x, keys=keys),
            })
        )
        w = b.const({}, NnWeightsType)
        cfg = b.const(run_config(device="cpu", seed=17, training=True))
        outs = b.const(out_names, ArrayType(StringType))
        return {
            "med": nn_run(m_net, w, inp.batch, outs, cfg),
            "empty": nn_run(m_net, w, inp.empty_batch, outs, cfg),
        }

    c_res = _run_on_east_c(
        tmp_path,
        "rng_parity",
        run_both,
        in_type,
        EastStruct({"batch": batch_med, "empty_batch": batch_empty}),
        out_type,
    )
    if c_res is not None:
        for name in exact_names:
            py_arr = py_cpu_med[name].value["data"].to_numpy(dtype=np.float64)
            c_arr = c_res["med"][name].value["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
            np.testing.assert_array_equal(c_arr, py_arr, err_msg=f"east-c vs east-py mismatch on {name}")
            assert list(c_res["empty"][name].value["shape"]) == [0, 256]  # type: ignore[index]
            assert len(c_res["empty"][name].value["data"]) == 0  # type: ignore[index]
        for name in normal_names:
            py_arr = py_cpu_med[name].value["data"].to_numpy(dtype=np.float64)
            c_arr = c_res["med"][name].value["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
            np.testing.assert_allclose(c_arr, py_arr, rtol=1e-6, atol=1e-6, err_msg=f"east-c vs east-py mismatch on {name}")
            assert list(c_res["empty"][name].value["shape"]) == [0, 256]  # type: ignore[index]
            assert len(c_res["empty"][name].value["data"]) == 0  # type: ignore[index]


def test_dropout_threshold_boundary_equivalence(tmp_path: Path) -> None:
    """Acceptance test #2: ``(top >= ceil(p * 2^53))`` matches ``(top.to(f64) * 2^-53 >= p)``
    bit-for-bit across boundary values of ``p``, including deterministic ``u0`` /
    ``nextafter(u0, 1.0)`` boundary probes exercising ``ceil`` in both ``east-py`` and ``east-c``."""
    boundary_ps = [
        0.0,
        1e-16,
        2.0**-53,
        math.nextafter(2.0**-53, 0.0),
        math.nextafter(2.0**-53, 1.0),
        0.125,
        0.15,
        0.5,
        0.999999,
        math.nextafter(1.0, 0.0),
    ]
    for p in boundary_ps:
        thresh = _dropout_threshold(p)
        assert thresh == int(math.ceil(p * (1 << 53)))
        cands = sorted({
            v
            for v in (
                0,
                1,
                2,
                (1 << 53) - 2,
                (1 << 53) - 1,
                thresh - 2,
                thresh - 1,
                thresh,
                thresh + 1,
                thresh + 2,
            )
            if 0 <= v < (1 << 53)
        })
        top = torch.tensor(cands, dtype=torch.int64)
        got = top >= thresh
        want = (top.to(torch.float64) * 2.0**-53) >= p
        assert torch.equal(got, want), f"threshold mismatch at p={p}"

    # Deterministic ceil boundary probe: pick the exact 53-bit draw for node 0 and node 1
    # so p == u0 MUST keep element [0, 0] and p == nextafter(u0, 1.0) MUST drop it (fails if ceil is dropped).
    path = mix64(mix64((42 & ((1 << 64) - 1)) ^ _SEED_SALT) + _GAMMA)
    top_at = int(_lsr(_draw_z(mix64(path + 1 * _GAMMA), torch.tensor([0], dtype=torch.int64), 1, torch.device("cpu")), 11)[0, 0])
    top_above = int(_lsr(_draw_z(mix64(path + 2 * _GAMMA), torch.tensor([0], dtype=torch.int64), 1, torch.device("cpu")), 11)[0, 0])
    p_exact_keep = math.ldexp(float(top_at), -53)
    p_just_drop = math.nextafter(math.ldexp(float(top_above), -53), 1.0)
    assert 0.0 < p_exact_keep < 1.0
    assert 0.0 < p_just_drop < 1.0

    test_ps = [p_exact_keep, p_just_drop, 0.0, 1e-16, 2.0**-53, 0.125, 0.15, 0.5, 0.999999]
    out_names = [f"d_{i}" for i in range(len(test_ps))]

    @East.function([], NetType)
    def make_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        return g.build({f"d_{i}": x.dropout(p) for i, p in enumerate(test_ps)})

    net = make_net()
    rows, cols = 64, 32
    rng = np.random.default_rng(77)
    x_f32 = rng.normal(size=(rows, cols)).astype(np.float32)
    x_f32[0, 0] = 1.5  # non-zero probe element for exact ceil boundary check
    batch = coerce_to({"x": _float_val(x_f32)}, NnBatchType)
    empty_w = coerce_to({}, NnWeightsType)
    cfg = _make_run_cfg(device="cpu", seed=42, training=True)
    py_out = nn_run(net, empty_w, batch, EastArray(StringType, out_names), cfg)

    # Confirm exact ceil boundary behavior on [0, 0]
    assert float(py_out["d_0"].value["data"].get(0)) != 0.0, "expected p == u0 to keep element [0, 0]"
    assert float(py_out["d_1"].value["data"].get(0)) == 0.0, "expected p == nextafter(u0, 1.0) to drop element [0, 0]"

    # Exact float64 reference comparison `(top.to(float64) * 2^-53) >= p`
    plan = build_plan(net, "test")
    keys = torch.arange(rows, dtype=torch.int64)
    x_t = torch.from_numpy(x_f32)
    for i, p in enumerate(test_ps):
        name = f"d_{i}"
        if p == 0.0:
            want = x_t
        else:
            node_name = plan.outputs[name]
            stream = mix64(path + (plan.index[node_name] + 1) * _GAMMA)
            top = _lsr(_draw_z(stream, keys, cols, torch.device("cpu")), 11)
            keep = (top.to(torch.float64) * 2.0**-53) >= p
            want = x_t * keep.to(torch.float32) * (1.0 / (1.0 - p))
        got = py_out[name].value["data"].to_numpy(dtype=np.float64).astype(np.float32).reshape(rows, cols)
        np.testing.assert_array_equal(got, want.numpy(), err_msg=f"east-py dropout mismatch at p={p}")

    # Cross-runner check on east-c (verifies C++ std::ceil boundary + bit-exactness across all p)
    @East.function([NnBatchType], NnBatchType)
    def run_boundary(b, inp):
        g = NetBuilder(b)
        x = g.input("x", 2)
        m_net = b.const(g.build({f"d_{i}": x.dropout(p) for i, p in enumerate(test_ps)}))
        w = b.const({}, NnWeightsType)
        c = b.const(run_config(device="cpu", seed=42, training=True))
        outs = b.const(out_names, ArrayType(StringType))
        return nn_run(m_net, w, inp, outs, c)

    c_out = _run_on_east_c(tmp_path, "dropout_bounds", run_boundary, NnBatchType, batch, NnBatchType)
    if c_out is not None:
        assert float(c_out["d_0"].value["data"].get(0)) != 0.0  # type: ignore[index]
        assert float(c_out["d_1"].value["data"].get(0)) == 0.0  # type: ignore[index]
        for i, p in enumerate(test_ps):
            name = f"d_{i}"
            py_arr = py_out[name].value["data"].to_numpy(dtype=np.float64)
            c_arr = c_out[name].value["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
            np.testing.assert_array_equal(c_arr, py_arr, err_msg=f"east-c vs east-py dropout mismatch at p={p}")


def test_frozen_param_bit_identity_under_ema(tmp_path: Path) -> None:
    """Acceptance test #4: ``trainable=False`` embedding table stays bit-identical
    (``0.0`` max abs diff) both in returned weights AND inside live EMA validation
    passes across 20 steps of ``nn_train`` with ``ema_decay=0.99, ema_warmup=True``
    on ``east-py`` CPU, ``east-c`` CPU, and CUDA when available."""

    @East.function([], NetType)
    def make_net(b):
        g = NetBuilder(b)
        ids = g.input("ids", 1, "integer")
        target = g.input("target", 2)
        emb = g.embedding(ids, 16, 8, name="frozen", trainable=False, init=("normal", 0.7))
        pred = emb.linear(8, 2, name="head", bias=True)
        loss = ((pred - target) ** 2).reshape(-1).mean(0)
        # Pure function of frozen weights so any in-loop EMA drift shows up in epoch validation
        val_frozen = emb.reshape(-1).sum(0)
        return g.build({"loss": loss, "pred": pred, "val_frozen": val_frozen})

    net = make_net()
    w0 = nn_init(net, 1972)
    batch = coerce_to(
        {
            "ids": _int_val(np.array([0, 5, 11, 15], dtype=np.int64)),
            "target": _float_val(np.array([[1.0, -0.5], [0.25, 0.75], [-1.0, 0.5], [0.5, -0.25]], dtype=np.float32)),
        },
        NnBatchType,
    )
    batches = EastArray(NnBatchType, [batch])

    init_frozen = w0["frozen.weight"]["data"].to_numpy(dtype=np.float64)
    init_head = w0["head.weight"]["data"].to_numpy(dtype=np.float64)

    devices = ["cpu", "cuda"] if torch.cuda.is_available() else ["cpu"]
    for dev in devices:
        cfg = _make_train_cfg(
            device=dev,
            epochs=20,
            lr=0.05,
            ema_decay=0.99,
            ema_warmup=True,
            validation={"value": "val_frozen", "weight": None},
            select="last",
        )
        res = nn_train(net, w0, batches, batches, cfg)
        trained_frozen = res["weights"]["frozen.weight"]["data"].to_numpy(dtype=np.float64)
        trained_head = res["weights"]["head.weight"]["data"].to_numpy(dtype=np.float64)
        np.testing.assert_array_equal(trained_frozen, init_frozen)
        assert float(np.max(np.abs(trained_head - init_head))) > 1e-3
        # Live EMA tensor evaluated during validation must not drift across epochs
        v0 = float(res["history"][0]["validation"].value)
        v_last = float(res["history"][-1]["validation"].value)
        assert v_last == v0, f"frozen param drifted inside EMA validation on {dev}: {v0!r} -> {v_last!r}"

    # Cross-runner verification on east-c CPU
    in_type = StructType([("w0", NnWeightsType), ("batch", NnBatchType)])

    @East.function([in_type], NnTrainResultType)
    def run_train_frozen(b, inp):
        g = NetBuilder(b)
        ids = g.input("ids", 1, "integer")
        target = g.input("target", 2)
        emb = g.embedding(ids, 16, 8, name="frozen", trainable=False, init=("normal", 0.7))
        pred = emb.linear(8, 2, name="head", bias=True)
        loss = ((pred - target) ** 2).reshape(-1).mean(0)
        val_frozen = emb.reshape(-1).sum(0)
        m_net = b.const(g.build({"loss": loss, "pred": pred, "val_frozen": val_frozen}))
        cfg = b.const(
            train_config(
                loss="loss",
                lr=0.05,
                epochs=20,
                device="cpu",
                ema={"decay": 0.99, "warmup": True},
                validation={"value": "val_frozen", "weight": None},
                select="last",
            )
        )
        return nn_train(m_net, inp.w0, [inp.batch], [inp.batch], cfg)

    c_res = _run_on_east_c(
        tmp_path,
        "frozen_ema",
        run_train_frozen,
        in_type,
        EastStruct({"w0": w0, "batch": batch}),
        NnTrainResultType,
    )
    if c_res is not None:
        c_frozen = c_res["weights"]["frozen.weight"]["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
        c_head = c_res["weights"]["head.weight"]["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
        np.testing.assert_array_equal(c_frozen, init_frozen)
        assert float(np.max(np.abs(c_head - init_head))) > 1e-3
        cv0 = float(c_res["history"][0]["validation"].value)  # type: ignore[index]
        cv_last = float(c_res["history"][-1]["validation"].value)  # type: ignore[index]
        assert cv_last == cv0, f"east-c frozen param drifted inside EMA validation: {cv0!r} -> {cv_last!r}"


@pytest.mark.skipif(not torch.cuda.is_available(), reason="CUDA GPU not available")
def test_cuda_dropout_perf_sanity() -> None:
    """Acceptance test #3 (CUDA perf): 3x (linear(256, 256) + dropout(0.15)) on
    [4800, 256] CUDA bf16 training=True completes in < 15 ms (vs ~77 ms before #1972)."""

    @East.function([], NetType)
    def make_net(b):
        g = NetBuilder(b)
        h = g.input("x", 2)
        for i in range(3):
            h = h.linear(256, 256, name=f"fc{i}").dropout(0.15)
        return g.build({"y": h})

    net = make_net()
    plan = build_plan(net, "test")
    dev = torch.device("cuda")
    w_prepared = prepare_weights(plan, _decode_weights(nn_init(net, 0)), dev, "test", trainable=False)
    rng = np.random.default_rng(1972)
    x_gpu = torch.from_numpy(rng.normal(size=(4800, 256)).astype(np.float32)).to(dev)
    interp = Interpreter("test", dev, True, 1)
    y_op = plan.outputs["y"]

    # Warmup
    with torch.no_grad(), torch.autocast(device_type="cuda", dtype=torch.bfloat16):
        for _ in range(3):
            interp.run(plan, w_prepared, {"x": x_gpu}, [y_op])
    torch.cuda.synchronize()

    t0 = time.perf_counter()
    with torch.no_grad(), torch.autocast(device_type="cuda", dtype=torch.bfloat16):
        for _ in range(10):
            interp.run(plan, w_prepared, {"x": x_gpu}, [y_op])
    torch.cuda.synchronize()
    mean_ms = (time.perf_counter() - t0) * 1000.0 / 10.0
    assert mean_ms < 15.0, f"expected < 15 ms per CUDA forward with 3x dropout, got {mean_ms:.2f} ms"
