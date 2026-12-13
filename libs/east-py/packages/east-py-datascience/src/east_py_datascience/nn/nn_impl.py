#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Neural networks as East data, run by torch (#1357): ``nn_init``,
``nn_train`` and ``nn_run`` over ``docs/neural-networks.md``.

The network is planned once per distinct value and its weights prepared once
per distinct weights (both kept in small caches), so a program calling
``nn_run`` thousands of times with one model converts and checks it once.
"""

from __future__ import annotations

import math
import sys
from collections import OrderedDict
from typing import Any

import numpy as np
from east import none, some
from east.runtime.platform import platform_function, platform_functions
from east.types.types import (
    ArrayType,
    BlobType,
    BooleanType,
    DictType,
    FloatType,
    IntegerType,
    OptionType,
    StringType,
)
from east.types.values import EastArray, EastBlob, EastDict, EastStruct, EastVariant, EastVector

from east_py_datascience.nn._plan import (
    NnError,
    ParamSpec,
    Plan,
    build_plan,
    collect_weights,
    decode,
)
from east_py_datascience.nn._torch import Interpreter, dtype_name, prepare_weights
from east_py_datascience.nn.types import (
    NetType,
    NnBatchType,
    NnRunConfigType,
    NnTrainConfigType,
    NnTrainHistoryType,
    NnTrainResultType,
    NnValueType,
    NnWeightsType,
    TensorType,
    _check_nn_support,
)

try:  # the C bridge: a value's frozen brand and its retention, for the caches' keys
    from east._eastc_bridge import (  # type: ignore[import-untyped]
        _proxy_frozen,
        _proxy_release,
        _proxy_retain,
    )
except ImportError:  # pragma: no cover - a runtime without the bridge holds python values alone
    _proxy_frozen = None
    _proxy_release = _proxy_retain = None

# key → (the plan, the C values retained for the key's addresses)
_PLANS: OrderedDict[tuple[Any, ...], tuple[Plan, list[int]]] = OrderedDict()
# key → (the prepared tensors, what keeps the key's addresses theirs: vector views, or retained C values)
_WEIGHTS: OrderedDict[tuple[Any, ...], tuple[dict[str, Any], list[Any], list[int]]] = OrderedDict()
_PLAN_CACHE_SIZE = 16
_WEIGHT_CACHE_SIZE = 8


def _frozen_address(value: Any) -> int | None:
    """A frozen (task-input) C-backed collection's address, which nothing can
    change under it while it is retained (#1357, R24); ``None`` for a python
    value or a value that can change."""
    ptr = getattr(value, "_c_ptr", None)
    if ptr is None or _proxy_frozen is None or not _proxy_frozen(ptr):
        return None
    return int(ptr)


def _evict(cache: OrderedDict[Any, Any], size: int, retained_at: int) -> None:
    """Drop the oldest entries past `size`, releasing the C values they retained."""
    while len(cache) > size:
        _, entry = cache.popitem(last=False)
        for ptr in entry[retained_at]:
            _proxy_release(ptr)

_ELEMENT_TYPES = {"float": FloatType, "float64": FloatType, "integer": IntegerType, "boolean": BooleanType}
_NUMPY_DTYPES = {"float": np.float32, "float64": np.float64, "integer": np.int64, "boolean": np.bool_}


# ============================================================================
# Preparation and caches
# ============================================================================


def _plan_for(net: Any, fn: str) -> tuple[tuple[Any, ...], Plan]:
    """The plan of a network, planned once per distinct value: a frozen
    network (a task input) is known by its collections' addresses, retained;
    any other by its decoded text."""
    parts = [net[name] for name in ("inputs", "params", "modules", "nodes", "outputs")]
    addresses = [_frozen_address(part) for part in parts]
    key: tuple[Any, ...]
    if all(address is not None for address in addresses):
        key = ("frozen", *addresses)
    else:
        key = ("text", repr(decode(net)))  # East dicts iterate in key order: one text per value
    entry = _PLANS.get(key)
    if entry is None:
        plan = build_plan(decode(net), fn)
        retained = [address for address in addresses if key[0] == "frozen" and address is not None]
        for ptr in retained:
            _proxy_retain(ptr)
        _PLANS[key] = (plan, retained)
        _evict(_PLANS, _PLAN_CACHE_SIZE, 1)
    else:
        _PLANS.move_to_end(key)
    return key, _PLANS[key][0]


def _decode_weights(weights: Any) -> dict[str, tuple[tuple[int, ...], np.ndarray]]:
    """Each weight's shape and its data as a read-only view (no copy)."""
    out = {}
    for name, tensor in weights.items():
        shape = tuple(int(d) for d in tensor["shape"])
        out[name] = (shape, tensor["data"].to_numpy())
    return out


def _weights_key(decoded: dict[str, tuple[tuple[int, ...], np.ndarray]]) -> tuple[Any, ...]:
    """A weights value's identity in O(weights), not O(elements) (#1357, R24):
    each weight's name, shape and the address and length of its data buffer.
    A Vector is immutable, so the same buffer at the same address holds the
    same elements; the cache keeps the views it keyed on, so no address is
    reused while its entry lives."""
    return tuple((name, shape, data.__array_interface__["data"][0], data.shape[0]) for name, (shape, data) in decoded.items())


def _prepared_weights(plan_key: tuple[Any, ...], plan: Plan, weights: Any, device: Any, fn: str) -> dict[str, Any]:
    """The weights prepared for the plan, once per distinct value: a frozen
    weights value (a task input) is known by its address, retained; any other
    by its vectors' addresses (``_weights_key``), their views kept."""
    address = _frozen_address(weights)
    decoded = None
    key: tuple[Any, ...]
    if address is not None:
        key = (plan_key, str(device), "frozen", address)
    else:
        decoded = _decode_weights(weights)
        key = (plan_key, str(device), "vectors", _weights_key(decoded))
    entry = _WEIGHTS.get(key)
    if entry is None:
        if decoded is None:
            decoded = _decode_weights(weights)
        prepared = prepare_weights(plan, decoded, device, fn)
        retained: list[int] = []
        if address is not None:
            _proxy_retain(address)
            retained.append(address)
        entry = (prepared, [data for _, data in decoded.values()], retained)
        _WEIGHTS[key] = entry
        _evict(_WEIGHTS, _WEIGHT_CACHE_SIZE, 2)
    else:
        _WEIGHTS.move_to_end(key)
    return entry[0]


def _device(tag: str, fn: str) -> Any:
    import torch

    if tag == "cpu":
        return torch.device("cpu")
    if tag == "cuda":
        if not torch.cuda.is_available():
            raise NnError(f"{fn}: CUDA is not available")
        return torch.device("cuda")
    return torch.device("cuda" if torch.cuda.is_available() else "cpu")


def _to_torch(value: tuple[str, dict[str, Any]], device: Any, fn: str, name: str) -> Any:
    import torch

    tag, tensor = value
    shape = tuple(int(d) for d in tensor["shape"])
    if any(d < 0 for d in shape):
        raise NnError(f"{fn}: '{name}' has negative dimension in shape {list(shape)}")
    data: np.ndarray = np.array(tensor["data"], dtype=_NUMPY_DTYPES[tag])  # a writable copy, torch's own
    count = int(math.prod(shape))
    if data.shape[0] != count:
        raise NnError(f"{fn}: '{name}' has {data.shape[0]} elements but its shape {list(shape)} holds {count}")
    return torch.from_numpy(data).reshape(shape).to(device)


def _from_torch(t: Any) -> EastVariant:
    tag = dtype_name(t)
    out = t.detach().cpu()
    if tag in ("float", "float64"):
        out = out.double()
    arr = out.contiguous().reshape(-1).numpy()
    return EastVariant(tag, _tensor_struct([int(d) for d in t.shape], arr, tag))


def _tensor_struct(shape: list[int], data: np.ndarray, tag: str = "float") -> EastStruct:
    return EastStruct(
        {"shape": EastArray(IntegerType, shape), "data": EastVector.from_numpy(data, _ELEMENT_TYPES[tag])}
    )


def _batch_tensors(batch: Any, device: Any, fn: str) -> dict[str, Any]:
    decoded = decode(batch)
    return {name: _to_torch(value, device, fn, name) for name, value in decoded.items()}


# ============================================================================
# nn_init
# ============================================================================


def _init_tensor(spec: ParamSpec, generator: Any) -> Any:
    import torch

    shape = list(spec.shape)
    if len(shape) >= 2:
        receptive = int(math.prod(shape[2:]))
        fan_in, fan_out = shape[1] * receptive, shape[0] * receptive
    elif len(shape) == 1:
        fan_in = fan_out = shape[0]
    else:
        fan_in = fan_out = 1
    fan_in, fan_out = max(fan_in, 1), max(fan_out, 1)
    kind, arg = spec.init, spec.init_arg
    f64 = torch.float64
    if kind == "zeros":
        return torch.zeros(shape, dtype=f64)
    if kind == "ones":
        return torch.ones(shape, dtype=f64)
    if kind == "constant":
        return torch.full(shape, float(arg or 0.0), dtype=f64)
    if kind == "normal":
        return torch.randn(shape, generator=generator, dtype=f64) * float(arg or 0.0)
    if kind == "uniform":
        return (torch.rand(shape, generator=generator, dtype=f64) * 2.0 - 1.0) * float(arg or 0.0)
    if kind == "xavier_uniform":
        bound = math.sqrt(6.0 / (fan_in + fan_out))
        return (torch.rand(shape, generator=generator, dtype=f64) * 2.0 - 1.0) * bound
    if kind == "xavier_normal":
        return torch.randn(shape, generator=generator, dtype=f64) * math.sqrt(2.0 / (fan_in + fan_out))
    if kind == "kaiming_uniform":
        bound = math.sqrt(6.0 / fan_in)
        return (torch.rand(shape, generator=generator, dtype=f64) * 2.0 - 1.0) * bound
    if kind == "kaiming_normal":
        return torch.randn(shape, generator=generator, dtype=f64) * math.sqrt(2.0 / fan_in)
    if kind == "trunc_normal":
        std = float(arg or 0.0)
        if std < 0.0:
            raise NnError(f"nn_init: trunc_normal std must be non-negative, got {std}")
        if std == 0.0:
            return torch.zeros(shape, dtype=f64)
        lo = math.erf(-2.0 / math.sqrt(2.0))
        hi = math.erf(2.0 / math.sqrt(2.0))
        u = torch.rand(shape, generator=generator, dtype=f64) * (hi - lo) + lo
        return torch.erfinv(u) * (math.sqrt(2.0) * std)
    if kind == "orthogonal":
        if len(shape) < 2:
            raise NnError("nn_init: orthogonal initialisation requires rank at least 2")
        gain = float(arg if arg is not None else 1.0)
        rows = shape[0]
        cols = int(math.prod(shape[1:]))
        flat = torch.randn((rows, cols), generator=generator, dtype=f64)
        if rows < cols:
            flat = flat.t()
        q, r = torch.linalg.qr(flat, mode="reduced")
        d = torch.diag(r)
        ph = torch.where(d < 0, -torch.ones_like(d), torch.ones_like(d))
        q = q * ph
        if rows < cols:
            q = q.t()
        return (q * gain).reshape(shape)
    raise NnError(f"nn_init: unknown initialisation '{kind}'")


@platform_function(name="nn_init", inputs=[NetType, IntegerType], output=NnWeightsType)
def nn_init(net: EastStruct, seed: int) -> EastDict:
    """Draw a network's weights (``docs/neural-networks.md`` §5).

    Every weight the network reaches — its own parameters, each called
    module's under the call's prefix — in sorted name order from a generator
    seeded with ``seed``: the same weights for a seed on either runner, which
    draw from torch's CPU generator alike.

    Args:
        net: ``NetType`` (``EastStruct``) - the network.
        seed: The generator's seed.

    Returns:
        ``NnWeightsType`` (``EastDict``): weight name → float tensor.
    """
    _check_nn_support()
    import torch

    fn = "nn_init"
    _, plan = _plan_for(net, fn)
    specs = collect_weights(plan, fn)
    generator = torch.Generator().manual_seed(int(seed))
    weights = {}
    for name in sorted(specs):
        t = _init_tensor(specs[name], generator)
        weights[name] = _tensor_struct(list(specs[name].shape), t.reshape(-1).numpy())
    return EastDict(StringType, TensorType, weights)


# ============================================================================
# nn_run
# ============================================================================


@platform_function(
    name="nn_run",
    inputs=[NetType, NnWeightsType, NnBatchType, ArrayType(StringType), NnRunConfigType],
    output=NnBatchType,
)
def nn_run(net: EastStruct, weights: EastDict, batch: EastDict, outputs: EastArray, config: EastStruct) -> EastDict:
    """Run a network on a batch and answer the outputs asked for (spec §5).

    Only the nodes those outputs need are evaluated. The network is planned
    and its weights prepared once per distinct value, so repeated calls with
    one model pay for the forward pass alone.

    Args:
        net: ``NetType`` (``EastStruct``) - the network.
        weights: ``NnWeightsType`` (``EastDict``) - its weights, by name.
        batch: ``NnBatchType`` (``EastDict``) - every input the network declares.
        outputs: ``Array<String>`` - names from the network's ``outputs``.
        config: ``NnRunConfigType`` (``EastStruct``) - ``device``, ``seed``, ``training``.

    Returns:
        ``NnBatchType`` (``EastDict``): each asked output by its name.
    """
    _check_nn_support()
    import torch

    fn = "nn_run"
    cfg = decode(config)
    device = _device(cfg["device"][0], fn)
    plan_key, plan = _plan_for(net, fn)
    names = [str(o) for o in outputs]
    for name in names:
        if name not in plan.outputs:
            raise NnError(f"{fn}: unknown output '{name}'")
    prepared = _prepared_weights(plan_key, plan, weights, device, fn)
    inputs = _batch_tensors(batch, device, fn)
    bf16 = cfg["precision"][0] == "bf16"
    interpreter = Interpreter(fn, device, bool(cfg["training"]), int(cfg["seed"]))
    with torch.no_grad(), torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=bf16):
        values = interpreter.run(plan, prepared, inputs, [plan.outputs[n] for n in names])
    return EastDict(StringType, NnValueType, {n: _from_torch(values[plan.outputs[n]]) for n in names})


# ============================================================================
# nn_train
# ============================================================================


_MASK64 = (1 << 64) - 1
_GAMMA = 0x9E3779B97F4A7C15


def shuffle_order(seed: int, epoch: int, n: int) -> list[int]:
    """The epoch's permutation of the batch indices (spec §5): Fisher–Yates
    driven by SplitMix64 from the state ``seed + epoch × 0x9E3779B97F4A7C15``,
    in unsigned 64-bit arithmetic, so both runners agree without torch."""
    state = ((seed & _MASK64) + epoch * _GAMMA) & _MASK64
    order = list(range(n))
    for i in range(n - 1, 0, -1):
        state = (state + _GAMMA) & _MASK64
        z = state
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & _MASK64
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & _MASK64
        z ^= z >> 31
        j = z % (i + 1)
        order[i], order[j] = order[j], order[i]
    return order


def _learning_rate(schedule: tuple[str, Any], lr: float, index: int, total: int) -> float:
    """The rate at `index` of `total` units of the schedule (steps, or epochs)."""
    tag, payload = schedule
    if tag == "constant":
        return lr
    warmup = int(payload["warmup_steps"])
    if index < warmup:
        return lr * (index + 1) / warmup
    if tag == "warmup_linear":
        return lr
    min_lr = float(payload["min_lr"])
    span = max(total - warmup, 1)
    progress = min((index - warmup) / span, 1.0)
    return min_lr + (lr - min_lr) * 0.5 * (1.0 + math.cos(math.pi * progress))


def _ema_decay(ema: dict[str, Any], steps_before: int) -> float:
    """The average's decay after `steps_before` steps: `min(d, (1 + s)/(10 + s))` when warming up."""
    decay = float(ema["decay"])
    if ema["warmup"]:
        return min(decay, (1.0 + steps_before) / (10.0 + steps_before))
    return decay


def _scalar(value: Any, what: str, fn: str) -> float:
    if value.dim() != 0:
        raise NnError(f"{fn}: the {what} output must be a scalar, got rank {value.dim()}")
    return float(value.detach().cpu())


def _validate(
    plan: Plan, weights: dict[str, Any], batches: list[dict[str, Any]],
    validation: dict[str, Any] | None, metrics: dict[str, dict[str, Any]],
    device: Any, seed: int, fn: str, autocast: Any,
) -> tuple[float | None, dict[str, float | None]]:
    """Evaluate primary validation and named metrics in one pass per validation batch."""
    import torch

    evaluator = Interpreter(fn, device, False, seed)
    operands: list[str] = []

    def add_operand(out_name: str) -> str:
        op = plan.outputs[out_name]
        if op not in operands:
            operands.append(op)
        return op

    val_op = add_operand(validation["value"]) if validation is not None else None
    val_w_op = add_operand(validation["weight"]) if validation is not None and validation["weight"] is not None else None
    metric_ops: dict[str, tuple[str, str | None]] = {}
    for mname, mspec in metrics.items():
        mv = add_operand(mspec["value"])
        mw = add_operand(mspec["weight"]) if mspec["weight"] is not None else None
        metric_ops[mname] = (mv, mw)

    total_val = 0.0
    total_val_w = 0.0
    metric_sums: dict[str, list[float]] = {mname: [0.0, 0.0] for mname in metrics}

    with torch.no_grad():
        for batch in batches:
            inputs = {name: t.to(device) for name, t in batch.items()}
            with autocast():
                values = evaluator.run(plan, weights, inputs, operands)
            if val_op is not None:
                total_val += _scalar(values[val_op], "validation", fn)
                total_val_w += 1.0 if val_w_op is None else _scalar(values[val_w_op], "validation weight", fn)
            for mname, (mv, mw) in metric_ops.items():
                metric_sums[mname][0] += _scalar(values[mv], f"metric '{mname}'", fn)
                metric_sums[mname][1] += 1.0 if mw is None else _scalar(values[mw], f"metric '{mname}' weight", fn)

    validated: float | None = None
    if val_op is not None:
        if total_val_w == 0.0:
            raise NnError(f"{fn}: the validation weights sum to 0")
        validated = total_val / total_val_w
    metric_out: dict[str, float | None] = {
        mname: (None if sw == 0.0 else sv / sw) for mname, (sv, sw) in metric_sums.items()
    }
    return validated, metric_out


@platform_function(
    name="nn_train",
    inputs=[NetType, NnWeightsType, ArrayType(NnBatchType), ArrayType(NnBatchType), NnTrainConfigType],
    output=NnTrainResultType,
)
def nn_train(
    net: EastStruct, weights: EastDict, batches: EastArray, validation_batches: EastArray, config: EastStruct
) -> EastStruct:
    """Train a network's weights with torch (spec §5).

    Each epoch runs every batch once — in order, or in the epoch's seeded
    permutation with ``shuffle`` — in training mode, minimising the scalar
    output ``config.loss`` by AdamW under the schedule, each parameter's weight
    decay scaled by its ``decay``, with gradient clipping and an exponential
    moving average of the weights (warmed up when asked); the ``validation``
    value, summed over ``validation_batches`` and divided by the summed
    weights in evaluation mode, drives early stopping with ``patience``.
    Batches stay on the host and move to the device one at a time. Answers the
    best epoch's weights (the EMA's when kept), one history entry per epoch
    run, and the best epoch.

    Args:
        net: ``NetType`` (``EastStruct``) - the network.
        weights: ``NnWeightsType`` (``EastDict``) - the starting weights (``nn_init``'s, or a checkpoint).
        batches: ``Array<NnBatchType>`` - the training batches, one step each.
        validation_batches: ``Array<NnBatchType>`` - the validation batches (may be empty).
        config: ``NnTrainConfigType`` (``EastStruct``).

    Returns:
        ``NnTrainResultType`` (``EastStruct``): ``weights``, ``history``, ``best_epoch``.
    """
    _check_nn_support()
    import torch

    fn = "nn_train"
    cfg = decode(config)
    device = _device(cfg["device"][0], fn)
    plan_key, plan = _plan_for(net, fn)
    del plan_key
    loss_out = cfg["loss"]
    if loss_out not in plan.outputs:
        raise NnError(f"{fn}: unknown output '{loss_out}'")
    loss_weight_out = cfg["loss_weight"]
    if loss_weight_out is not None and loss_weight_out not in plan.outputs:
        raise NnError(f"{fn}: unknown output '{loss_weight_out}'")
    validation = cfg["validation"]
    if validation is not None:
        for name in (validation["value"], validation["weight"]):
            if name is not None and name not in plan.outputs:
                raise NnError(f"{fn}: unknown output '{name}'")
    metrics_cfg: dict[str, dict[str, Any]] = cfg["metrics"]
    for mspec in metrics_cfg.values():
        for name in (mspec["value"], mspec["weight"]):
            if name is not None and name not in plan.outputs:
                raise NnError(f"{fn}: unknown output '{name}'")
    if len(batches) == 0:
        raise NnError(f"{fn}: there are no batches")
    epochs = int(cfg["epochs"])
    if epochs < 1:
        raise NnError(f"{fn}: epochs must be at least 1")
    grad_accum_steps = int(cfg["grad_accum_steps"])
    if grad_accum_steps < 1:
        raise NnError(f"{fn}: grad_accum_steps must be at least 1")
    progress = cfg["progress"]
    if progress is not None and int(progress) < 1:
        raise NnError(f"{fn}: progress must be at least 1")
    schedule = cfg["schedule"]
    is_plateau = schedule[0] == "reduce_on_plateau"
    if is_plateau:
        p_cfg = schedule[1]
        if not 0.0 < float(p_cfg["factor"]) < 1.0:
            raise NnError(f"{fn}: reduce_on_plateau factor must be in (0, 1)")
        if int(p_cfg["patience"]) < 1:
            raise NnError(f"{fn}: reduce_on_plateau patience must be at least 1")
        if float(p_cfg["min_lr"]) < 0.0 or float(p_cfg["threshold"]) < 0.0:
            raise NnError(f"{fn}: reduce_on_plateau min_lr and threshold must not be negative")

    specs = collect_weights(plan, fn)
    decoded_initial = _decode_weights(weights)
    params = prepare_weights(plan, decoded_initial, device, fn, trainable=True)
    trainable = [params[n] for n in sorted(specs) if specs[n].trainable]
    if not trainable:
        raise NnError(f"{fn}: the network has no trainable parameters")
    _, opt = cfg["optimizer"]
    lr = float(opt["lr"])
    # one parameter group per distinct (decay, lr_scale) pair, in sorted name order
    groups: dict[tuple[float, float], list[Any]] = {}
    for n in sorted(specs):
        if specs[n].trainable:
            groups.setdefault((specs[n].decay, specs[n].lr_scale), []).append(params[n])
    optimizer = torch.optim.AdamW(
        [
            {
                "params": ps,
                "lr": lr * lr_scale,
                "weight_decay": float(opt["weight_decay"]) * decay,
                "lr_scale": lr_scale,
            }
            for (decay, lr_scale), ps in groups.items()
        ],
        lr=lr, betas=(float(opt["beta1"]), float(opt["beta2"])), eps=float(opt["eps"]),
    )
    clip = cfg["clip_norm"]
    ema_cfg = cfg["ema"]
    ema = (
        {n: (p.detach().clone() if specs[n].trainable else p.detach()) for n, p in params.items()}
        if ema_cfg is not None
        else None
    )
    host = torch.device("cpu")
    train_batches = [_batch_tensors(b, host, fn) for b in batches]
    val_batches = [_batch_tensors(b, host, fn) for b in validation_batches]
    per_epoch = schedule[0] in ("warmup_cosine", "warmup_linear") and schedule[1]["unit"][0] == "epoch"
    per_step = schedule[0] in ("warmup_cosine", "warmup_linear") and schedule[1]["unit"][0] == "step"
    steps_per_epoch = (len(train_batches) + grad_accum_steps - 1) // grad_accum_steps
    total_steps = epochs * steps_per_epoch
    bf16 = cfg["precision"][0] == "bf16"
    select_last = cfg["select"][0] == "last"

    def autocast() -> Any:
        return torch.autocast(device_type=device.type, dtype=torch.bfloat16, enabled=bf16)

    current_lr = lr

    def apply_lr(base_lr: float) -> None:
        nonlocal current_lr
        current_lr = base_lr
        for group in optimizer.param_groups:
            group["lr"] = base_lr * float(group["lr_scale"])

    seed = int(cfg["seed"])
    trainer = Interpreter(fn, device, True, seed, frozenset(cfg["recompute"]))
    loss_operand = plan.outputs[loss_out]
    loss_weight_operand = None if loss_weight_out is None else plan.outputs[loss_weight_out]
    train_operands = (
        [loss_operand]
        if loss_weight_operand is None or loss_weight_operand == loss_operand
        else [loss_operand, loss_weight_operand]
    )

    history: list[dict[str, Any]] = []
    best_value = math.inf
    best_epoch = 0
    best_weights: dict[str, np.ndarray] | None = None
    last_weights: dict[str, np.ndarray] | None = None
    patience = cfg["patience"]
    stale = 0
    step = 0
    micro_step = 0
    plateau_best = math.inf
    plateau_bad = 0

    def finish_step(accum_count: int, epoch_num: int, last_loss_value: float) -> None:
        nonlocal step
        if per_step:
            apply_lr(_learning_rate(schedule, lr, step, total_steps))
        if accum_count > 1:
            inv = 1.0 / float(accum_count)
            with torch.no_grad():
                for p in trainable:
                    if p.grad is not None:
                        p.grad.mul_(inv)
        if clip is not None:
            torch.nn.utils.clip_grad_norm_(trainable, float(clip))
        optimizer.step()
        optimizer.zero_grad(set_to_none=True)
        if ema is not None:
            d = _ema_decay(ema_cfg, step)
            with torch.no_grad():
                for n, p in params.items():
                    if specs[n].trainable:
                        ema[n].mul_(d).add_(p.detach(), alpha=1.0 - d)
        step += 1
        if progress is not None and step % int(progress) == 0:
            sys.stderr.write(f"{fn}: epoch {epoch_num} step {step}/{total_steps} loss {last_loss_value!r}\n")

    optimizer.zero_grad(set_to_none=True)
    for epoch in range(1, epochs + 1):
        total_loss = 0.0
        active_batches = 0
        accum = 0
        last_loss_value = 0.0
        if per_epoch:
            apply_lr(_learning_rate(schedule, lr, epoch - 1, epochs))
        order = shuffle_order(seed, epoch, len(train_batches)) if cfg["shuffle"] else range(len(train_batches))
        for index in order:
            inputs = {name: t.to(device) for name, t in train_batches[index].items()}
            trainer.step = micro_step + 1  # the draws' stream: active micro-batch from 1 (spec §4)
            with autocast():
                outs = trainer.run(plan, params, inputs, train_operands)
            loss = outs[loss_operand]
            if loss.dim() != 0:
                raise NnError(f"{fn}: the loss output '{loss_out}' must be a scalar, got rank {loss.dim()}")
            if loss_weight_operand is not None:
                lw = _scalar(outs[loss_weight_operand], "loss_weight", fn)
                if lw <= 0.0:
                    continue
            loss.backward()
            micro_step += 1
            active_batches += 1
            accum += 1
            last_loss_value = float(loss.detach().cpu())
            total_loss += last_loss_value
            if accum >= grad_accum_steps:
                finish_step(accum, epoch, last_loss_value)
                accum = 0
        if accum > 0:
            finish_step(accum, epoch, last_loss_value)
            accum = 0

        mean_loss = total_loss / active_batches if active_batches > 0 else 0.0
        evaluated = ema if ema is not None else {n: p.detach() for n, p in params.items()}
        validated: float | None = None
        metric_values: dict[str, float | None] = dict.fromkeys(metrics_cfg, None)
        if val_batches and (validation is not None or metrics_cfg):
            validated, metric_values = _validate(
                plan, evaluated, val_batches, validation, metrics_cfg, device, seed, fn, autocast,
            )
        epoch_lr = current_lr
        history.append(
            {
                "epoch": epoch,
                "loss": mean_loss,
                "validation": validated,
                "metrics": metric_values,
                "learning_rate": epoch_lr,
            }
        )
        if progress is not None:
            sys.stderr.write(
                f"{fn}: epoch {epoch}/{epochs} loss {mean_loss!r} validation "
                f"{'none' if validated is None else repr(validated)} lr {epoch_lr!r}\n"
            )
        monitored = validated if validated is not None else mean_loss
        improved = monitored < best_value
        if improved:
            stale = 0
            best_value = monitored
        else:
            stale += 1
        if select_last:
            best_epoch = epoch
            last_weights = {
                n: t.detach().cpu().double().reshape(-1).numpy()
                for n, t in evaluated.items()
                if specs[n].trainable
            }
        elif improved or best_weights is None:
            best_epoch = epoch
            best_weights = {
                n: t.detach().cpu().double().reshape(-1).numpy()
                for n, t in evaluated.items()
                if specs[n].trainable
            }
        if is_plateau:
            p_cfg = schedule[1]
            if monitored < plateau_best - float(p_cfg["threshold"]):
                plateau_best = monitored
                plateau_bad = 0
            else:
                plateau_bad += 1
                if plateau_bad >= int(p_cfg["patience"]):
                    apply_lr(max(float(p_cfg["min_lr"]), current_lr * float(p_cfg["factor"])))
                    plateau_bad = 0
        if patience is not None and stale >= int(patience):
            break

    chosen_weights = last_weights if select_last else best_weights
    assert chosen_weights is not None
    result_weights = {
        n: _tensor_struct(
            list(specs[n].shape),
            chosen_weights[n] if specs[n].trainable else decoded_initial[n][1],
        )
        for n in sorted(specs)
    }
    entries: list[EastStruct] = [
        EastStruct(
            {
                "epoch": int(h["epoch"]),
                "loss": float(h["loss"]),
                "validation": none if h["validation"] is None else some(float(h["validation"])),
                "metrics": EastDict(
                    StringType,
                    OptionType(FloatType),
                    {k: (none if v is None else some(float(v))) for k, v in h["metrics"].items()},
                ),
                "learning_rate": float(h["learning_rate"]),
            }
        )
        for h in history
    ]
    return EastStruct(
        {
            "weights": EastDict(StringType, TensorType, result_weights),
            "history": EastArray(NnTrainHistoryType, entries),
            "best_epoch": int(best_epoch),
        }
    )


# ============================================================================
# nn_import_torch, nn_export_torch (spec §5): torch state dicts as weights
# ============================================================================


def _torch_names(names: Any) -> dict[str, str]:
    """``names`` as weight name → torch name."""
    return {str(k): str(v) for k, v in names.items()}


@platform_function(name="nn_import_torch", inputs=[BlobType, DictType(StringType, StringType)], output=NnWeightsType)
def nn_import_torch(blob: EastBlob, names: EastDict) -> EastDict:
    """Read a torch state dict (``torch.save``'s bytes) as weights (spec §5).

    Each float tensor of the state dict becomes a weight: under the weight
    name ``names`` maps to its torch name, or under its torch name when none
    does. float32 tensors arrive exactly (the weights at rest are f64).

    Args:
        blob: ``Blob`` - ``torch.save``'s bytes, a state dict of float tensors.
        names: ``Dict<String, String>`` - weight name → torch name.

    Returns:
        ``NnWeightsType`` (``EastDict``): weight name → float tensor.
    """
    _check_nn_support()
    import io

    import torch

    fn = "nn_import_torch"
    # The C runtime's export (libtorch's pickle_save) tags its containers with
    # torch.jit._pickle.restore_type_tag, which the weights-only unpickler does
    # not allow by default: allowed here, and nothing else.
    from torch.jit._pickle import restore_type_tag

    try:
        with torch.serialization.safe_globals([restore_type_tag]):
            state = torch.load(io.BytesIO(bytes(blob)), map_location="cpu", weights_only=True)
    except Exception as e:  # noqa: BLE001 - torch's own wording is the detail
        raise NnError(f"{fn}: the blob is not a torch state dict: {e}") from e
    if not isinstance(state, dict):
        raise NnError(f"{fn}: the blob holds a {type(state).__name__}, not a state dict")
    by_torch_name: dict[str, list[str]] = {}
    for weight, torch_name in _torch_names(names).items():
        by_torch_name.setdefault(torch_name, []).append(weight)
    weights: dict[str, Any] = {}
    for torch_name, tensor in state.items():
        if not isinstance(tensor, torch.Tensor):
            raise NnError(f"{fn}: the state dict's '{torch_name}' is not a tensor")
        if not tensor.dtype.is_floating_point:
            raise NnError(f"{fn}: the state dict's '{torch_name}' is {str(tensor.dtype).removeprefix('torch.')}, not a float tensor")
        for weight in by_torch_name.get(str(torch_name), [str(torch_name)]):
            if weight in weights:
                raise NnError(f"{fn}: two entries of the state dict name the weight '{weight}'")
            weights[weight] = _tensor_struct(
                [int(d) for d in tensor.shape], tensor.detach().cpu().contiguous().double().reshape(-1).numpy()
            )
    for torch_name, mapped in by_torch_name.items():
        if torch_name not in state:
            raise NnError(f"{fn}: the state dict has no '{torch_name}' (named for '{mapped[0]}')")
    return EastDict(StringType, TensorType, weights)


@platform_function(name="nn_export_torch", inputs=[NnWeightsType, DictType(StringType, StringType)], output=BlobType)
def nn_export_torch(weights: EastDict, names: EastDict) -> EastBlob:
    """Write weights as a torch state dict, ``torch.save``'s bytes (spec §5).

    Each weight is a float32 tensor under ``names``' torch name for it, or its
    own name; python's ``torch.load`` and ``nn_import_torch`` read the bytes.

    Args:
        weights: ``NnWeightsType`` (``EastDict``) - the weights, by name.
        names: ``Dict<String, String>`` - weight name → torch name.

    Returns:
        ``Blob``: ``torch.save``'s bytes.
    """
    _check_nn_support()
    import io

    import torch

    fn = "nn_export_torch"
    mapping = _torch_names(names)
    state: dict[str, Any] = {}
    for weight, tensor in weights.items():
        torch_name = mapping.get(str(weight), str(weight))
        if torch_name in state:
            raise NnError(f"{fn}: two weights are named '{torch_name}' for torch")
        shape = [int(d) for d in tensor["shape"]]
        data = np.array(tensor["data"].to_numpy(), dtype=np.float32)
        state[torch_name] = torch.from_numpy(data).reshape(shape)
    buffer = io.BytesIO()
    torch.save(state, buffer)
    return EastBlob(buffer.getvalue())


nn_impl = platform_functions(__name__)

__all__ = ["nn_export_torch", "nn_impl", "nn_import_torch", "nn_init", "nn_run", "nn_train", "shuffle_order"]
