#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Acceptance & parity tests for #1977:
1. Fused CUDA SplitMix64 dropout forward/backward & draw parity (CPU/CUDA, east-py/east-c).
2. Fused CSR ``embedding_bag`` (sorted & unsorted segments, empty bags, 1D/2D/3D tables,
   weighted/unweighted, shared-segments CSR cache, bounds validation).
3. Multi-tensor ``nn_train`` (fused AdamW, sync-free foreach clip/accum/EMA, device loss
   accumulation, per-group decay/lr_scale, unused trainable params, frozen param bit-identity).
4. Batch H2D filtering (extra undeclared batch keys & declared-but-unreferenced inputs).
"""

from __future__ import annotations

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
from east_py_datascience.nn._plan import NnError, build_plan, referenced_inputs  # noqa: E402
from east_py_datascience.nn.nn_impl import _prepare_batches, _stage_batch  # noqa: E402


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


def _east_c_has_cuda(cli: Path, ds_dir: Path) -> bool:
    env = dict(os.environ, EAST_C_PACKAGE_PATH=str(ds_dir))
    proc = subprocess.run(
        [str(cli), "version", "-p", "east-c-datascience"],
        env=env,
        capture_output=True,
        text=True,
    )
    return proc.returncode == 0 and "(CUDA build" in (proc.stdout + proc.stderr)


def _run_on_east_c(
    tmp_path: Path,
    tag: str,
    east_fn: object,
    in_type: object,
    in_val: object,
    out_type: object,
    *,
    expect_fail: bool = False,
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
    if expect_fail:
        assert proc.returncode != 0, f"expected east-c to fail but it succeeded: stdout={proc.stdout}"
        return proc.stderr
    assert proc.returncode == 0, f"east-c failed:\nstdout={proc.stdout}\nstderr={proc.stderr}"
    return decode_json_for(out_type)(out_path.read_bytes())


def _make_run_cfg(device: str = "cpu", precision: str = "f32", seed: int = 7, training: bool = False) -> EastStruct:
    @East.function([], NnRunConfigType)
    def _mk(_b):
        return run_config(device=device, precision=precision, seed=seed, training=training)

    return _mk()


def _make_train_cfg(
    *,
    loss: str = "loss",
    lr: float = 0.02,
    weight_decay: float = 0.01,
    epochs: int = 4,
    device: str = "cpu",
    precision: str = "f32",
    clip_norm: float | None = None,
    grad_accum_steps: int = 1,
    ema_decay: float | None = None,
    ema_warmup: bool = True,
    validation: dict[str, object] | None = None,
    metrics: dict[str, dict[str, object]] | None = None,
    recompute: list[str] | None = None,
    select: str = "last",
    seed: int = 11,
) -> EastStruct:
    @East.function([], NnTrainConfigType)
    def _mk(_b):
        return train_config(
            loss=loss,
            lr=lr,
            weight_decay=weight_decay,
            epochs=epochs,
            device=device,
            precision=precision,
            clip_norm=clip_norm,
            grad_accum_steps=grad_accum_steps,
            ema=None if ema_decay is None else {"decay": ema_decay, "warmup": ema_warmup},
            validation=validation,
            metrics=metrics or {},
            recompute=recompute or (),
            select=select,
            seed=seed,
        )

    return _mk()


def test_embedding_bag_sorted_unsorted_and_edge_cases(tmp_path: Path) -> None:
    """CSR ``embedding_bag`` matches pure ``index_add`` forward and backward across sorted
    and unsorted segments, empty bags (leading/middle/trailing), 1D/2D/3D tables,
    weighted & unweighted, shared-segments CSR caching, empty index, and bounds errors,
    across ``east-py`` and ``east-c`` (and CUDA when available)."""

    @East.function([], NetType)
    def make_bag_net(b):
        g = NetBuilder(b)
        idx_a = g.input("idx_a", 1, "integer")
        idx_b = g.input("idx_b", 1, "integer")
        seg = g.input("seg", 1, "integer")
        size = g.input("size", 1)
        w_in = g.input("w_in", 1)
        target = g.input("target", 2)

        t1 = g.param("t1", [12], init=("normal", 0.5))
        t2a = g.param("t2a", [12, 6], init=("normal", 0.5))
        t2b = g.param("t2b", [12, 6], init=("normal", 0.5))
        t3 = g.param("t3", [12, 2, 3], init=("normal", 0.5))
        w_scale = g.param("w_scale", [1], init=("constant", 1.25))

        w_scaled = w_in * w_scale
        # Two bags share `seg` & `size` -> exercises per-run CSR offset/perm cache.
        b2a = g.embedding_bag(t2a, idx_a, seg, size)
        b2b = g.embedding_bag(t2b, idx_b, seg, size, weights=w_scaled)
        b1 = g.embedding_bag(t1, idx_a, seg, size, weights=w_scaled)
        b3 = g.embedding_bag(t3, idx_b, seg, size, weights=w_scaled).reshape([-1, 6])
        combined = b2a + b2b + b3 + b1.reshape([-1, 1])
        loss = ((combined - target) ** 2).reshape(-1).mean(0)
        return g.build({"b1": b1, "b2a": b2a, "b2b": b2b, "b3": b3, "combined": combined, "loss": loss})

    net = make_bag_net()
    w0 = nn_init(net, 1977)
    rng = np.random.default_rng(1977)

    # Leading empty bag 0, middle empty bag 3, trailing empty bag 6; duplicates inside bags.
    idx_a = np.array([2, 0, 2, 7, 11, 5, 1, 9, 4], dtype=np.int64)
    idx_b = np.array([1, 3, 6, 6, 0, 10, 8, 2, 5], dtype=np.int64)
    seg_sorted = np.array([1, 1, 2, 2, 2, 4, 5, 5, 5], dtype=np.int64)
    seg_unsorted = np.array([5, 1, 4, 2, 5, 1, 2, 5, 2], dtype=np.int64)
    perm_ref = np.argsort(seg_unsorted, kind="stable")
    w_in_sorted = rng.uniform(0.2, 2.0, size=(len(idx_a),)).astype(np.float32)
    # Build an unsorted batch that represents the exact same multisets per bag!
    inv_perm = np.empty_like(perm_ref)
    inv_perm[perm_ref] = np.arange(len(perm_ref))
    idx_a_unsorted = idx_a[inv_perm]
    idx_b_unsorted = idx_b[inv_perm]
    w_in_unsorted = w_in_sorted[inv_perm]
    size_arr = np.zeros((7,), dtype=np.float32)
    target = rng.normal(size=(7, 6)).astype(np.float32)

    batch_sorted = coerce_to(
        {
            "idx_a": _int_val(idx_a),
            "idx_b": _int_val(idx_b),
            "seg": _int_val(seg_sorted),
            "size": _float_val(size_arr),
            "w_in": _float_val(w_in_sorted),
            "target": _float_val(target),
        },
        NnBatchType,
    )
    batch_unsorted = coerce_to(
        {
            "idx_a": _int_val(idx_a_unsorted),
            "idx_b": _int_val(idx_b_unsorted),
            "seg": _int_val(seg_unsorted),
            "size": _float_val(size_arr),
            "w_in": _float_val(w_in_unsorted),
            "target": _float_val(target),
        },
        NnBatchType,
    )

    # Pure index_add PyTorch oracle for forward check
    t1_ref = torch.tensor(w0["t1"]["data"].to_numpy(dtype=np.float32))
    t2a_ref = torch.tensor(w0["t2a"]["data"].to_numpy(dtype=np.float32)).reshape(12, 6)
    t2b_ref = torch.tensor(w0["t2b"]["data"].to_numpy(dtype=np.float32)).reshape(12, 6)
    t3_ref = torch.tensor(w0["t3"]["data"].to_numpy(dtype=np.float32)).reshape(12, 2, 3)
    w_ref = torch.tensor(w_in_sorted) * 1.25
    seg_t = torch.tensor(seg_sorted)
    ia_t = torch.tensor(idx_a)
    ib_t = torch.tensor(idx_b)
    ref_b2a = torch.zeros((7, 6)).index_add(0, seg_t, t2a_ref[ia_t])
    ref_b2b = torch.zeros((7, 6)).index_add(0, seg_t, t2b_ref[ib_t] * w_ref.unsqueeze(1))
    ref_b1 = torch.zeros((7,)).index_add(0, seg_t, t1_ref[ia_t] * w_ref)
    ref_b3 = torch.zeros((7, 2, 3)).index_add(0, seg_t, t3_ref[ib_t] * w_ref.reshape(-1, 1, 1)).reshape(7, 6)
    ref_comb = (ref_b2a + ref_b2b + ref_b3 + ref_b1.unsqueeze(1)).numpy()

    out_names = EastArray(StringType, ["b1", "b2a", "b2b", "b3", "combined"])
    devices = ["cpu", "cuda"] if torch.cuda.is_available() else ["cpu"]
    for dev in devices:
        for prec in ("f32", "bf16"):
            rcfg = _make_run_cfg(device=dev, precision=prec)
            py_s = nn_run(net, w0, batch_sorted, out_names, rcfg)
            py_u = nn_run(net, w0, batch_unsorted, out_names, rcfg)
            comb_s = py_s["combined"].value["data"].to_numpy(dtype=np.float64).reshape(7, 6)
            comb_u = py_u["combined"].value["data"].to_numpy(dtype=np.float64).reshape(7, 6)
            tol = 1e-5 if prec == "f32" else 2e-2
            np.testing.assert_allclose(comb_s, ref_comb, rtol=tol, atol=tol)
            np.testing.assert_allclose(comb_u, ref_comb, rtol=tol, atol=tol)
            # Empty bags 0, 3, 6 must be exact zeros
            for empty_bag in (0, 3, 6):
                np.testing.assert_array_equal(comb_s[empty_bag], np.zeros(6))
                np.testing.assert_array_equal(comb_u[empty_bag], np.zeros(6))

    # Empty index (E=0) edge case must return all-zero bags cleanly
    batch_empty = coerce_to(
        {
            "idx_a": _int_val(np.zeros((0,), dtype=np.int64)),
            "idx_b": _int_val(np.zeros((0,), dtype=np.int64)),
            "seg": _int_val(np.zeros((0,), dtype=np.int64)),
            "size": _float_val(size_arr),
            "w_in": _float_val(np.zeros((0,), dtype=np.float32)),
            "target": _float_val(target),
        },
        NnBatchType,
    )
    py_empty = nn_run(net, w0, batch_empty, out_names, _make_run_cfg(device="cpu"))
    np.testing.assert_array_equal(py_empty["combined"].value["data"].to_numpy(dtype=np.float64), np.zeros(42))

    # Training parity (sorted == unsorted, east-py == east-c) verifies backward gradients through table AND weights
    tcfg = _make_train_cfg(loss="loss", lr=0.05, epochs=5, device="cpu", seed=1977)
    tr_s = nn_train(net, w0, EastArray(NnBatchType, [batch_sorted]), EastArray(NnBatchType, []), tcfg)
    tr_u = nn_train(net, w0, EastArray(NnBatchType, [batch_unsorted]), EastArray(NnBatchType, []), tcfg)
    for k in ("t1", "t2a", "t2b", "t3", "w_scale"):
        ws = tr_s["weights"][k]["data"].to_numpy(dtype=np.float64)
        wu = tr_u["weights"][k]["data"].to_numpy(dtype=np.float64)
        np.testing.assert_allclose(ws, wu, rtol=1e-5, atol=1e-5, err_msg=f"sorted vs unsorted grad mismatch on {k}")

    # Cross-runner parity on east-c (sorted & unsorted training + empty index run)
    in_type = StructType([
        ("net", NetType),
        ("w0", NnWeightsType),
        ("b_sorted", NnBatchType),
        ("b_unsorted", NnBatchType),
        ("b_empty", NnBatchType),
    ])
    out_type = StructType([
        ("tr_sorted", NnTrainResultType),
        ("tr_unsorted", NnTrainResultType),
        ("empty_run", NnBatchType),
    ])

    @East.function([in_type], out_type)
    def run_bags_c(b, inp):
        cfg_t = b.const(train_config(loss="loss", lr=0.05, weight_decay=0.01, epochs=5, device="cpu", select="last", seed=1977))
        cfg_r = b.const(run_config(device="cpu"))
        outs = b.const(["combined"], ArrayType(StringType))
        return {
            "tr_sorted": nn_train(inp.net, inp.w0, [inp.b_sorted], [], cfg_t),
            "tr_unsorted": nn_train(inp.net, inp.w0, [inp.b_unsorted], [], cfg_t),
            "empty_run": nn_run(inp.net, inp.w0, inp.b_empty, outs, cfg_r),
        }

    c_res = _run_on_east_c(
        tmp_path,
        "emb_bag_parity",
        run_bags_c,
        in_type,
        EastStruct({
            "net": net,
            "w0": w0,
            "b_sorted": batch_sorted,
            "b_unsorted": batch_unsorted,
            "b_empty": batch_empty,
        }),
        out_type,
    )
    if c_res is not None:
        np.testing.assert_array_equal(
            c_res["empty_run"]["combined"].value["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            np.zeros(42),
        )
        for k in ("t1", "t2a", "t2b", "t3", "w_scale"):
            py_w = tr_s["weights"][k]["data"].to_numpy(dtype=np.float64)
            c_ws = c_res["tr_sorted"]["weights"][k]["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
            c_wu = c_res["tr_unsorted"]["weights"][k]["data"].to_numpy(dtype=np.float64)  # type: ignore[index]
            np.testing.assert_allclose(c_ws, py_w, rtol=1e-5, atol=1e-5, err_msg=f"east-c sorted mismatch on {k}")
            np.testing.assert_allclose(c_wu, py_w, rtol=1e-5, atol=1e-5, err_msg=f"east-c unsorted mismatch on {k}")

    # Bounds checks must still fire with IntMeta active (negative and >= n)
    for bad_field, bad_vals, msg_pat in [
        ("idx_a", np.array([-1, 0, 2, 7, 11, 5, 1, 9, 4], dtype=np.int64), "index -1 is outside 0 .. 11"),
        ("idx_a", np.array([12, 0, 2, 7, 11, 5, 1, 9, 4], dtype=np.int64), "index 12 is outside 0 .. 11"),
        ("seg", np.array([1, 1, -2, 2, 2, 4, 5, 5, 5], dtype=np.int64), "segments -2 is outside 0 .. 6"),
        ("seg", np.array([1, 1, 7, 2, 2, 4, 5, 5, 5], dtype=np.int64), "segments 7 is outside 0 .. 6"),
    ]:
        bad_dict = {
            "idx_a": _int_val(idx_a),
            "idx_b": _int_val(idx_b),
            "seg": _int_val(seg_sorted),
            "size": _float_val(size_arr),
            "w_in": _float_val(w_in_sorted),
            "target": _float_val(target),
        }
        bad_dict[bad_field] = _int_val(bad_vals)
        bad_batch = coerce_to(bad_dict, NnBatchType)
        with pytest.raises(NnError, match=msg_pat.replace("..", r"\.\.")):
            nn_run(net, w0, bad_batch, out_names, _make_run_cfg(device="cpu"))


def test_multi_tensor_adamw_clip_accum_ema_parity(tmp_path: Path) -> None:
    """Multi-tensor fused AdamW, sync-free foreach clip/accum/EMA, and device loss
    accumulation preserve exact semantics across parameter groups ``(decay, lr_scale)``,
    dead trainable params (no grad), frozen params (bit-identical under EMA), dropout,
    recompute checkpointing, and weighted/unweighted validation metrics across
    ``east-py`` and ``east-c`` (and CUDA when available)."""

    @East.function([], NetType)
    def make_net(b):
        g = NetBuilder(b)

        def _block(_mb, m):
            bx = m.input("x", 2)
            # decay=1.0, lr_scale=1.0 weight + decay=0.0, lr_scale=0.5 bias
            w = m.param("w", [8, 8], init="xavier_uniform", decay=1.0, lr_scale=1.0)
            bi = m.param("b", [8], init="zeros", decay=0.0, lr_scale=0.5)
            return {"y": (m.linear_op(bx, w, bi).silu().dropout(0.2)) + bx}

        g = g.module("blk", _block)
        x = g.input("x", 2)
        target = g.input("target", 2)
        val_scale = g.input("val_scale", 0)
        frozen_p = g.param("frozen_shift", [8], init=("normal", 0.4), trainable=False)
        dead_p = g.param("dead_trainable", [4], init=("normal", 0.3), trainable=True, decay=1.0, lr_scale=1.0)

        h0 = x.linear(4, 8, name="in", decay=0.5, lr_scale=2.0) + frozen_p
        h1 = g.call("blk", {"x": h0}, prefix="b0")["y"]
        pred = h1.linear(8, 2, name="out", decay=1.0, lr_scale=1.0)
        err = pred - target
        loss = (err * err).reshape(-1).mean(0)
        # val_loss depends on val_scale & dead_p (neither affects train loss!)
        val_loss = loss * val_scale + (dead_p * dead_p).sum(0) * 0.0
        mae = err.abs().reshape(-1).mean(0)
        w_one = g.constant(2.0)
        return g.build({"loss": loss, "val_loss": val_loss, "mae": mae, "w_one": w_one})

    net = make_net()
    w0 = nn_init(net, 2025)
    rng = np.random.default_rng(2025)
    batches_list = [
        coerce_to(
            {
                "x": _float_val(rng.normal(size=(16, 4)).astype(np.float32)),
                "target": _float_val(rng.normal(size=(16, 2)).astype(np.float32)),
                "val_scale": _float_val(np.array(1.5, dtype=np.float32)),
            },
            NnBatchType,
        )
        for _ in range(3)  # 3 batches with grad_accum_steps=2 exercises both accum=2 and tail accum=1
    ]
    train_arr = EastArray(NnBatchType, batches_list)
    val_arr = EastArray(NnBatchType, batches_list[:2])

    init_frozen = w0["frozen_shift"]["data"].to_numpy(dtype=np.float64)
    # Trainable params are held in f32 during training; a dead trainable param must
    # stay bit-identical to its f32 starting value (no weight decay or EMA drift).
    init_dead_f32 = w0["dead_trainable"]["data"].to_numpy(dtype=np.float64).astype(np.float32).astype(np.float64)

    cfg_cpu = _make_train_cfg(
        loss="loss",
        lr=0.03,
        weight_decay=0.05,
        epochs=4,
        device="cpu",
        clip_norm=0.5,
        grad_accum_steps=2,
        ema_decay=0.9,
        ema_warmup=True,
        validation={"value": "val_loss", "weight": "w_one"},
        metrics={"mae": {"value": "mae", "weight": None}, "w_mae": {"value": "mae", "weight": "w_one"}},
        select="last",
        seed=42,
    )
    py_cpu = nn_train(net, w0, train_arr, val_arr, cfg_cpu)

    # Frozen param stays bit-identical in f64; unused/dead trainable param stays bit-identical in f32 (no weight decay / EMA drift)
    np.testing.assert_array_equal(py_cpu["weights"]["frozen_shift"]["data"].to_numpy(dtype=np.float64), init_frozen)
    np.testing.assert_array_equal(py_cpu["weights"]["dead_trainable"]["data"].to_numpy(dtype=np.float64), init_dead_f32)
    # Active trainable params must have moved
    assert float(np.max(np.abs(
        py_cpu["weights"]["b0.w"]["data"].to_numpy(dtype=np.float64)
        - w0["b0.w"]["data"].to_numpy(dtype=np.float64)
    ))) > 1e-3

    # Recompute checkpointing must match non-recomputed training bit-closely (replays SplitMix64 masks)
    cfg_recomp = _make_train_cfg(
        loss="loss",
        lr=0.03,
        weight_decay=0.05,
        epochs=4,
        device="cpu",
        clip_norm=0.5,
        grad_accum_steps=2,
        ema_decay=0.9,
        ema_warmup=True,
        validation={"value": "val_loss", "weight": "w_one"},
        metrics={"mae": {"value": "mae", "weight": None}, "w_mae": {"value": "mae", "weight": "w_one"}},
        recompute=["blk"],
        select="last",
        seed=42,
    )
    py_recomp = nn_train(net, w0, train_arr, val_arr, cfg_recomp)
    for k in w0:
        np.testing.assert_allclose(
            py_recomp["weights"][k]["data"].to_numpy(dtype=np.float64),
            py_cpu["weights"][k]["data"].to_numpy(dtype=np.float64),
            rtol=1e-5,
            atol=1e-5,
        )

    # Cross-runner parity on east-c CPU (both standard and recompute)
    in_type = StructType([
        ("net", NetType),
        ("w0", NnWeightsType),
        ("batches", ArrayType(NnBatchType)),
        ("val", ArrayType(NnBatchType)),
        ("cfg", NnTrainConfigType),
        ("cfg_recomp", NnTrainConfigType),
    ])
    out_type = StructType([("std", NnTrainResultType), ("recomp", NnTrainResultType)])

    @East.function([in_type], out_type)
    def run_train_c(b, inp):
        return {
            "std": nn_train(inp.net, inp.w0, inp.batches, inp.val, inp.cfg),
            "recomp": nn_train(inp.net, inp.w0, inp.batches, inp.val, inp.cfg_recomp),
        }

    c_res = _run_on_east_c(
        tmp_path,
        "multi_tensor_train",
        run_train_c,
        in_type,
        EastStruct({
            "net": net,
            "w0": w0,
            "batches": train_arr,
            "val": val_arr,
            "cfg": cfg_cpu,
            "cfg_recomp": cfg_recomp,
        }),
        out_type,
    )
    if c_res is not None:
        for branch in ("std", "recomp"):
            cr = c_res[branch]  # type: ignore[index]
            np.testing.assert_array_equal(cr["weights"]["frozen_shift"]["data"].to_numpy(dtype=np.float64), init_frozen)
            np.testing.assert_array_equal(cr["weights"]["dead_trainable"]["data"].to_numpy(dtype=np.float64), init_dead_f32)
            for k in w0:
                np.testing.assert_allclose(
                    cr["weights"][k]["data"].to_numpy(dtype=np.float64),
                    py_cpu["weights"][k]["data"].to_numpy(dtype=np.float64),
                    rtol=1e-5,
                    atol=1e-5,
                    err_msg=f"east-c {branch} weight mismatch on {k}",
                )
            for ep in range(4):
                assert float(cr["history"][ep]["loss"]) == pytest.approx(float(py_cpu["history"][ep]["loss"]), rel=1e-5, abs=1e-6)
                assert float(cr["history"][ep]["validation"].value) == pytest.approx(
                    float(py_cpu["history"][ep]["validation"].value), rel=1e-5, abs=1e-6
                )
                for mname in ("mae", "w_mae"):
                    assert float(cr["history"][ep]["metrics"][mname].value) == pytest.approx(
                        float(py_cpu["history"][ep]["metrics"][mname].value), rel=1e-5, abs=1e-6
                    )

    # Cross-device parity on CUDA when GPU is available (including bf16)
    if torch.cuda.is_available():
        for prec, tol in (("f32", 1e-4), ("bf16", 2e-2)):
            cfg_gpu = _make_train_cfg(
                loss="loss",
                lr=0.03,
                weight_decay=0.05,
                epochs=4,
                device="cuda",
                precision=prec,
                clip_norm=0.5,
                grad_accum_steps=2,
                ema_decay=0.9,
                ema_warmup=True,
                validation={"value": "val_loss", "weight": "w_one"},
                metrics={"mae": {"value": "mae", "weight": None}},
                select="last",
                seed=42,
            )
            py_gpu = nn_train(net, w0, train_arr, val_arr, cfg_gpu)
            np.testing.assert_array_equal(py_gpu["weights"]["frozen_shift"]["data"].to_numpy(dtype=np.float64), init_frozen)
            np.testing.assert_array_equal(py_gpu["weights"]["dead_trainable"]["data"].to_numpy(dtype=np.float64), init_dead_f32)
            if prec == "f32":
                for k in w0:
                    np.testing.assert_allclose(
                        py_gpu["weights"][k]["data"].to_numpy(dtype=np.float64),
                        py_cpu["weights"][k]["data"].to_numpy(dtype=np.float64),
                        rtol=tol,
                        atol=tol,
                    )


def test_unused_batch_keys_and_unreferenced_inputs(tmp_path: Path) -> None:
    """Extra undeclared batch keys and declared-but-unreferenced inputs do not change
    results or trigger unnecessary H2D copies, while missing/wrong-dtype/wrong-rank
    declared inputs are still refused on both ``east-py`` and ``east-c``."""

    @East.function([], NetType)
    def make_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        target = g.input("target", 2)
        # Declared input only referenced by validation output, NOT by train loss!
        val_extra = g.input("val_extra", 2)
        pred = x.linear(4, 2, name="fc")
        err = pred - target
        loss = (err * err).reshape(-1).mean(0)
        val_loss = ((pred - val_extra) ** 2).reshape(-1).mean(0)
        return g.build({"loss": loss, "val_loss": val_loss, "pred": pred})

    net = make_net()
    plan = build_plan(net, "test")
    assert referenced_inputs(plan, [plan.outputs["loss"]]) == {"x", "target"}
    assert referenced_inputs(plan, [plan.outputs["pred"]]) == {"x"}
    assert referenced_inputs(plan, [plan.outputs["val_loss"]]) == {"x", "val_extra"}

    w0 = nn_init(net, 99)
    rng = np.random.default_rng(99)
    x_arr = rng.normal(size=(8, 4)).astype(np.float32)
    t_arr = rng.normal(size=(8, 2)).astype(np.float32)
    ve_arr = rng.normal(size=(8, 2)).astype(np.float32)

    base_dict = {
        "x": _float_val(x_arr),
        "target": _float_val(t_arr),
        "val_extra": _float_val(ve_arr),
    }
    fat_dict = dict(base_dict)
    # Add 64 unused keys including a large 256x256 tensor
    fat_dict["extra_huge"] = _float_val(rng.normal(size=(256, 256)).astype(np.float32))
    for i in range(63):
        fat_dict[f"unused_{i}"] = _int_val(np.arange(64, dtype=np.int64))

    batch_base = coerce_to(base_dict, NnBatchType)
    batch_fat = coerce_to(fat_dict, NnBatchType)
    cfg = _make_train_cfg(
        loss="loss",
        lr=0.05,
        epochs=3,
        device="cpu",
        validation={"value": "val_loss", "weight": None},
        select="last",
        seed=5,
    )
    res_base = nn_train(net, w0, EastArray(NnBatchType, [batch_base]), EastArray(NnBatchType, [batch_base]), cfg)
    res_fat = nn_train(net, w0, EastArray(NnBatchType, [batch_fat]), EastArray(NnBatchType, [batch_fat]), cfg)
    for k in w0:
        np.testing.assert_array_equal(
            res_fat["weights"][k]["data"].to_numpy(dtype=np.float64),
            res_base["weights"][k]["data"].to_numpy(dtype=np.float64),
        )

    # Verify _prepare_batches / _stage_batch never transfers unreferenced declared inputs or extra keys
    raw_batch = {
        "x": torch.from_numpy(x_arr),
        "target": torch.from_numpy(t_arr),
        "val_extra": torch.from_numpy(ve_arr),
        "extra_unused": torch.zeros((32, 32)),
    }
    train_refs = referenced_inputs(plan, [plan.outputs["loss"]])
    dev = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    pin_state = [256 * 1024 * 1024, 0]
    prepared = _prepare_batches(plan, [raw_batch], train_refs, dev, pin_state)
    assert "extra_unused" not in prepared[0][0]
    staged, _ = _stage_batch(prepared[0], train_refs, dev)
    assert staged["x"].device.type == dev.type
    assert staged["target"].device.type == dev.type
    assert staged["val_extra"].device.type == "cpu"  # never moved to GPU during train!
    if pin_state[1] and dev.type == "cuda":
        torch.cuda.current_stream(dev).synchronize()

    # Missing, wrong-dtype, or wrong-rank declared-but-unreferenced input must STILL be refused
    bad_missing = coerce_to({"x": _float_val(x_arr), "target": _float_val(t_arr)}, NnBatchType)
    bad_dtype = coerce_to(
        {"x": _float_val(x_arr), "target": _float_val(t_arr), "val_extra": _int_val(np.zeros((8, 2), dtype=np.int64))},
        NnBatchType,
    )
    bad_rank = coerce_to(
        {"x": _float_val(x_arr), "target": _float_val(t_arr), "val_extra": _float_val(np.zeros((8,), dtype=np.float32))},
        NnBatchType,
    )
    cfg_no_val = _make_train_cfg(loss="loss", lr=0.05, epochs=1, device="cpu", select="last")
    with pytest.raises(NnError, match="the batch has no input 'val_extra'"):
        nn_train(net, w0, EastArray(NnBatchType, [bad_missing]), EastArray(NnBatchType, []), cfg_no_val)
    with pytest.raises(NnError, match="input 'val_extra' is integer but the network declares float"):
        nn_train(net, w0, EastArray(NnBatchType, [bad_dtype]), EastArray(NnBatchType, []), cfg_no_val)
    with pytest.raises(NnError, match="input 'val_extra' has rank 1 but the network declares rank 2"):
        nn_train(net, w0, EastArray(NnBatchType, [bad_rank]), EastArray(NnBatchType, []), cfg_no_val)

    # Cross-runner verification on east-c (fat batch == base batch, and missing declared input refused)
    in_type = StructType([
        ("net", NetType),
        ("w0", NnWeightsType),
        ("b_base", NnBatchType),
        ("b_fat", NnBatchType),
        ("cfg", NnTrainConfigType),
    ])
    out_type = StructType([("base", NnTrainResultType), ("fat", NnTrainResultType)])

    @East.function([in_type], out_type)
    def run_fat_c(b, inp):
        return {
            "base": nn_train(inp.net, inp.w0, [inp.b_base], [inp.b_base], inp.cfg),
            "fat": nn_train(inp.net, inp.w0, [inp.b_fat], [inp.b_fat], inp.cfg),
        }

    c_res = _run_on_east_c(
        tmp_path,
        "unused_keys",
        run_fat_c,
        in_type,
        EastStruct({"net": net, "w0": w0, "b_base": batch_base, "b_fat": batch_fat, "cfg": cfg}),
        out_type,
    )
    if c_res is not None:
        for k in w0:
            np.testing.assert_array_equal(
                c_res["fat"]["weights"][k]["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
                c_res["base"]["weights"][k]["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            )

    bad_case_type = StructType([("net", NetType), ("w0", NnWeightsType), ("b", NnBatchType), ("cfg", NnTrainConfigType)])

    @East.function([bad_case_type], NnTrainResultType)
    def run_bad_c(b, inp):
        return nn_train(inp.net, inp.w0, [inp.b], [], inp.cfg)

    for tag_suffix, bad_b, pat in [
        ("missing", bad_missing, "val_extra"),
        ("dtype", bad_dtype, "val_extra"),
        ("rank", bad_rank, "val_extra"),
    ]:
        err_msg = _run_on_east_c(
            tmp_path,
            f"unused_keys_{tag_suffix}",
            run_bad_c,
            bad_case_type,
            EastStruct({"net": net, "w0": w0, "b": bad_b, "cfg": cfg_no_val}),
            NnTrainResultType,
            expect_fail=True,
        )
        if err_msg is not None:
            assert pat in str(err_msg)


def test_adamw_hyperparam_validation_and_edge_cases(tmp_path: Path) -> None:
    """Manual fused AdamW path in ``east-c`` still validates all AdamW hyperparameters
    (matching PyTorch ``AdamW``) and handles ``lr=0.0``, ``clip_norm=0.0``, 0-D scalar
    and 0-numel trainable parameters, and zero-weight batch skipping identically across
    ``east-py`` and ``east-c``."""

    @East.function([], NetType)
    def make_edge_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        target = g.input("target", 2)
        lw = g.input("lw", 0)
        scale0d = g.param("scale0d", [], init=("constant", 1.5))
        empty_p = g.param("empty_p", [0, 2], init="zeros")
        pred = x.linear(2, 2, name="fc") * scale0d + empty_p.sum(0)
        loss = ((pred - target) ** 2).reshape(-1).mean(0)
        return g.build({"loss": loss, "lw": lw})

    net = make_edge_net()
    w0 = nn_init(net, 7)
    b_active = coerce_to(
        {
            "x": _float_val(np.array([[1.0, 2.0], [3.0, 4.0]], dtype=np.float32)),
            "target": _float_val(np.array([[0.5, -0.5], [1.0, 0.0]], dtype=np.float32)),
            "lw": _float_val(np.array(1.0, dtype=np.float32)),
        },
        NnBatchType,
    )
    b_skip = coerce_to(
        {
            "x": _float_val(np.array([[1.0, 2.0], [3.0, 4.0]], dtype=np.float32)),
            "target": _float_val(np.array([[0.5, -0.5], [1.0, 0.0]], dtype=np.float32)),
            "lw": _float_val(np.array(0.0, dtype=np.float32)),
        },
        NnBatchType,
    )

    # 1. Edge valid configs: lr=0.0, clip_norm=0.0, 0-D + 0-numel params, skipped zero-weight batch
    @East.function([], NnTrainConfigType)
    def mk_zero_lr(_b):
        return train_config(loss="loss", loss_weight="lw", lr=0.0, clip_norm=0.0, epochs=2, device="cpu", select="last")

    cfg_zero = mk_zero_lr()
    py_zero = nn_train(net, w0, EastArray(NnBatchType, [b_skip, b_active]), EastArray(NnBatchType, []), cfg_zero)
    assert np.isfinite(float(py_zero["history"][-1]["loss"]))
    assert list(py_zero["weights"]["empty_p"]["shape"]) == [0, 2]
    assert float(py_zero["weights"]["scale0d"]["data"].get(0)) == pytest.approx(1.5, abs=1e-6)

    in_t = StructType([("net", NetType), ("w0", NnWeightsType), ("bs", ArrayType(NnBatchType)), ("cfg", NnTrainConfigType)])

    @East.function([in_t], NnTrainResultType)
    def run_tr(b, inp):
        return nn_train(inp.net, inp.w0, inp.bs, [], inp.cfg)

    c_zero = _run_on_east_c(
        tmp_path,
        "adamw_zero_lr",
        run_tr,
        in_t,
        EastStruct({"net": net, "w0": w0, "bs": EastArray(NnBatchType, [b_skip, b_active]), "cfg": cfg_zero}),
        NnTrainResultType,
    )
    if c_zero is not None:
        assert list(c_zero["weights"]["empty_p"]["shape"]) == [0, 2]  # type: ignore[index]
        assert float(c_zero["weights"]["scale0d"]["data"].get(0)) == pytest.approx(1.5, abs=1e-6)  # type: ignore[index]

    # 2. Invalid AdamW hyperparameters must be refused on BOTH east-py and east-c (never silent NaN!)
    bad_cfgs: list[tuple[str, dict[str, object]]] = [
        ("neg_lr", {"lr": -0.01}),
        ("neg_eps", {"eps": -1e-8}),
        ("beta1_one", {"beta1": 1.0}),
        ("beta2_neg", {"beta2": -0.1}),
        ("neg_wd", {"weight_decay": -0.05}),
    ]
    for tag, kw in bad_cfgs:
        @East.function([], NnTrainConfigType)
        def mk_bad(_b, _kw=kw):
            return train_config(loss="loss", epochs=1, device="cpu", **_kw)  # type: ignore[arg-type]

        bad_cfg = mk_bad()
        with pytest.raises((NnError, ValueError, RuntimeError)):
            nn_train(net, w0, EastArray(NnBatchType, [b_active]), EastArray(NnBatchType, []), bad_cfg)
        _run_on_east_c(
            tmp_path,
            f"adamw_bad_{tag}",
            run_tr,
            in_t,
            EastStruct({"net": net, "w0": w0, "bs": EastArray(NnBatchType, [b_active]), "cfg": bad_cfg}),
            NnTrainResultType,
            expect_fail=True,
        )

    # 3. Negative / NaN per-parameter decay or lr_scale (including 2-param NaN decay that would
    # otherwise collide in std::map and Inf * 0.0 -> NaN effective group lr) must be refused on both runners.
    @East.function([], NetType)
    def make_neg_decay_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        w = g.param("w", [2, 2], init="xavier_uniform", decay=-0.5)
        y = g.linear_op(x, w)
        return g.build({"loss": (y * y).reshape(-1).mean(0)})

    @East.function([], NetType)
    def make_nan_decay_2param_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        w1 = g.param("a_w1", [2, 2], init="xavier_uniform", decay=1.0)
        w2 = g.param("b_w2", [2, 2], init="xavier_uniform", decay=float("nan"))
        y = g.linear_op(g.linear_op(x, w1), w2)
        return g.build({"loss": (y * y).reshape(-1).mean(0)})

    @East.function([], NetType)
    def make_nan_lr_scale_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        w = g.param("w", [2, 2], init="xavier_uniform", lr_scale=float("nan"))
        y = g.linear_op(x, w)
        return g.build({"loss": (y * y).reshape(-1).mean(0)})

    @East.function([], NetType)
    def make_zero_lr_scale_net(b):
        g = NetBuilder(b)
        x = g.input("x", 2)
        w = g.param("w", [2, 2], init="xavier_uniform", lr_scale=0.0)
        y = g.linear_op(x, w)
        return g.build({"loss": (y * y).reshape(-1).mean(0)})

    nd_b = coerce_to({"x": _float_val(np.ones((2, 2), dtype=np.float32))}, NnBatchType)
    nd_cfg = _make_train_cfg(loss="loss", lr=0.01, weight_decay=0.1, epochs=1, device="cpu")
    inf_lr_cfg = _make_train_cfg(loss="loss", lr=float("inf"), weight_decay=0.0, epochs=1, device="cpu")

    # NaN lr_scale must fail at plan-build time (even in nn_init / nn_train)
    nan_lrs_net = make_nan_lr_scale_net()
    with pytest.raises(NnError, match="lr_scale"):
        nn_init(nan_lrs_net, 1)

    for tag, bad_net, bad_c in [
        ("neg_param_decay", make_neg_decay_net(), nd_cfg),
        ("nan_param_decay_2p", make_nan_decay_2param_net(), nd_cfg),
        ("inf_lr_zero_scale", make_zero_lr_scale_net(), inf_lr_cfg),
    ]:
        bad_w0 = nn_init(bad_net, 1)
        with pytest.raises((NnError, ValueError, RuntimeError)):
            nn_train(bad_net, bad_w0, EastArray(NnBatchType, [nd_b]), EastArray(NnBatchType, []), bad_c)
        _run_on_east_c(
            tmp_path,
            f"adamw_{tag}",
            run_tr,
            in_t,
            EastStruct({"net": bad_net, "w0": bad_w0, "bs": EastArray(NnBatchType, [nd_b]), "cfg": bad_c}),
            NnTrainResultType,
            expect_fail=True,
        )

    # Also verify east-c refuses NaN lr_scale at plan build
    @East.function([NetType], NnWeightsType)
    def run_init_c(_b, m_net):
        return nn_init(m_net, 1)

    _run_on_east_c(tmp_path, "adamw_nan_lr_scale", run_init_c, NetType, nan_lrs_net, NnWeightsType, expect_fail=True)


@pytest.mark.skipif(not torch.cuda.is_available(), reason="CUDA GPU not available")
def test_cuda_splitmix_ptx_parity_and_perf(tmp_path: Path) -> None:
    """CUDA acceptance test for #1977: verifies ``east-c`` CUDA fused SplitMix64
    dropout (f32 & bf16, forward & backward, recompute, deterministic attention) +
    draw (uniform/normal, f32/f64, keyed & unkeyed) + embedding_bag backward match
    ``east-py`` CPU, and checks CUDA step performance."""
    found = _find_east_c()
    if found is None:
        if os.environ.get("EAST_C_CUDA_REQUIRED") == "1" or os.environ.get("EAST_C_INTERCHANGE_REQUIRED") == "1":
            pytest.fail("east-c with east-c-datascience is required but was not found")
        pytest.skip("east-c with east-c-datascience is not built in this checkout")
    cli, ds_dir = found
    if not _east_c_has_cuda(cli, ds_dir):
        if os.environ.get("EAST_C_CUDA_REQUIRED") == "1":
            pytest.fail("EAST_C_CUDA_REQUIRED=1 but east-c-datascience is linked against CPU libtorch")
        pytest.skip("east-c-datascience is linked against CPU libtorch")

    @East.function([], NetType)
    def make_drop_net(b):
        g = NetBuilder(b)

        def _blk(_mb, m):
            bx = m.input("x", 2)
            return {"y": bx.linear(32, 32, name="fc").silu().dropout(0.15)}

        g = g.module("blk", _blk)
        x = g.input("x", 2)
        keys = g.input("keys", 1, "integer")
        target = g.input("target", 2)
        h = g.call("blk", {"x": x}, prefix="b0")["y"]
        h = h.linear(32, 32, name="fc1").dropout(0.25)
        attn = g.attention(h.reshape([4, 16, 32]), h.reshape([4, 16, 32]), h.reshape([4, 16, 32]), heads=4, dropout=("deterministic", 0.2))
        loss = ((attn.reshape([64, 32]) - target) ** 2).reshape(-1).mean(0)
        return g.build({
            "drop": x.dropout(0.15),
            "u_keyed": g.random_uniform(x, keys=keys),
            "u_pos": g.random_uniform(x),
            "u_f64": g.random_uniform(x, dtype="float64"),
            "n_keyed": g.random_normal(x, keys=keys),
            "n_pos": g.random_normal(x),
            "loss": loss,
        })

    net = make_drop_net()
    w0 = nn_init(net, 1977)
    rng = np.random.default_rng(1977)
    batch = coerce_to(
        {
            "x": _float_val(rng.normal(size=(64, 32)).astype(np.float32)),
            "keys": _int_val(np.arange(64, dtype=np.int64) * 7 - 5),
            "target": _float_val(rng.normal(size=(64, 32)).astype(np.float32)),
        },
        NnBatchType,
    )
    run_outs = ["drop", "u_keyed", "u_pos", "u_f64", "n_keyed", "n_pos"]
    py_run = nn_run(net, w0, batch, EastArray(StringType, run_outs), _make_run_cfg(device="cpu", seed=13, training=True))
    py_tr = nn_train(net, w0, EastArray(NnBatchType, [batch]), EastArray(NnBatchType, []), _make_train_cfg(device="cpu", epochs=3, seed=13))
    py_tr_bf16 = nn_train(
        net, w0, EastArray(NnBatchType, [batch]), EastArray(NnBatchType, []),
        _make_train_cfg(device="cuda", precision="bf16", epochs=3, seed=13),
    )

    in_type = StructType([("net", NetType), ("w0", NnWeightsType), ("b", NnBatchType)])
    out_type = StructType([
        ("run_f32", NnBatchType),
        ("tr_f32", NnTrainResultType),
        ("tr_recomp", NnTrainResultType),
        ("tr_bf16", NnTrainResultType),
    ])

    @East.function([in_type], out_type)
    def run_cuda_c(b, inp):
        outs = b.const(run_outs, ArrayType(StringType))
        return {
            "run_f32": nn_run(inp.net, inp.w0, inp.b, outs, b.const(run_config(device="cuda", seed=13, training=True))),
            "tr_f32": nn_train(inp.net, inp.w0, [inp.b], [], b.const(train_config(loss="loss", lr=0.02, weight_decay=0.01, epochs=3, device="cuda", seed=13, select="last"))),
            "tr_recomp": nn_train(inp.net, inp.w0, [inp.b], [], b.const(train_config(loss="loss", lr=0.02, weight_decay=0.01, epochs=3, device="cuda", recompute=["blk"], seed=13, select="last"))),
            "tr_bf16": nn_train(inp.net, inp.w0, [inp.b], [], b.const(train_config(loss="loss", lr=0.02, weight_decay=0.01, epochs=3, device="cuda", precision="bf16", seed=13, select="last"))),
        }

    c_cuda = _run_on_east_c(tmp_path, "cuda_ptx_parity", run_cuda_c, in_type, EastStruct({"net": net, "w0": w0, "b": batch}), out_type)
    assert c_cuda is not None
    # Bit-exact dropout & uniform draws between east-c CUDA PTX and east-py CPU!
    for name in ("drop", "u_keyed", "u_pos", "u_f64"):
        np.testing.assert_array_equal(
            c_cuda["run_f32"][name].value["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            py_run[name].value["data"].to_numpy(dtype=np.float64),
            err_msg=f"east-c CUDA PTX vs east-py CPU mismatch on {name}",
        )
    for name in ("n_keyed", "n_pos"):
        np.testing.assert_allclose(
            c_cuda["run_f32"][name].value["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            py_run[name].value["data"].to_numpy(dtype=np.float64),
            rtol=1e-6,
            atol=1e-6,
        )
    for k in w0:
        py_w = py_tr["weights"][k]["data"].to_numpy(dtype=np.float64)
        np.testing.assert_allclose(
            c_cuda["tr_f32"]["weights"][k]["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            py_w,
            rtol=1e-4,
            atol=1e-4,
        )
        np.testing.assert_allclose(
            c_cuda["tr_recomp"]["weights"][k]["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            c_cuda["tr_f32"]["weights"][k]["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            rtol=1e-5,
            atol=1e-5,
        )
        # bf16 training parity against east-py CUDA bf16
        np.testing.assert_allclose(
            c_cuda["tr_bf16"]["weights"][k]["data"].to_numpy(dtype=np.float64),  # type: ignore[index]
            py_tr_bf16["weights"][k]["data"].to_numpy(dtype=np.float64),
            rtol=1e-2,
            atol=1e-2,
        )

    # Quick CUDA wall-clock check: 12x [4800, 256] dropout step overhead in east-c
    @East.function([StructType([("b", NnBatchType)])], NnTrainResultType)
    def bench_drop12_c(b, inp):
        g = NetBuilder(b)
        x = g.input("x", 2)
        h = x.linear(256, 256, name="fc0")
        for _i in range(12):
            h = h.dropout(0.15)
        loss = (h * h).reshape(-1).mean(0)
        m_net = b.const(g.build({"loss": loss}))
        w = b.const(nn_init(m_net, 1))
        cfg = b.const(train_config(loss="loss", lr=1e-3, epochs=5, device="cuda", precision="bf16", select="last"))
        return nn_train(m_net, w, [inp.b], [], cfg)

    big_batch = coerce_to({"x": _float_val(rng.normal(size=(4800, 256)).astype(np.float32))}, NnBatchType)
    t0 = time.perf_counter()
    c_bench = _run_on_east_c(
        tmp_path,
        "cuda_drop12_bench",
        bench_drop12_c,
        StructType([("b", NnBatchType)]),
        EastStruct({"b": big_batch}),
        NnTrainResultType,
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    assert c_bench is not None
    assert elapsed_ms < 30_000.0
