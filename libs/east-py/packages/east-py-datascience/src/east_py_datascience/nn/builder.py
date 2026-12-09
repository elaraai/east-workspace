#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Host-side ergonomic builder for ``NetType``, ``NnTrainConfigType``, and ``NnRunConfigType``.

Zero wire or runtime impact: :class:`NetBuilder` constructs ordinary coerced
``EastStruct`` values of ``NetType`` (identical to hand-assembled maps) that
run on both ``east-py`` and ``east-c`` (``libtorch``).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from typing import Any

from east import (
    EastArray,
    EastDict,
    EastSet,
    EastStruct,
    EastVariant,
    coerce_to,
    none,
    some,
    variant,
)
from east.types.types import (
    IntegerType,
    StringType,
)

from east_py_datascience.nn.types import (
    NetType,
    NnAttentionDropoutType,
    NnConstantType,
    NnDeviceType,
    NnDTypeType,
    NnGeluType,
    NnInitType,
    NnInputSpecType,
    NnMaskType,
    NnOptimizerType,
    NnPadModeType,
    NnParamSpecType,
    NnPrecisionType,
    NnReduceType,
    NnRotaryType,
    NnScheduleType,
    NnScheduleUnitType,
    NnSelectType,
    NnStepsType,
    NnValidationType,
)


def _encode_init(init: str | tuple[str, float]) -> Any:
    if isinstance(init, str):
        return variant(init, None, NnInitType)
    tag, arg = init
    return variant(tag, float(arg), NnInitType)


def _encode_mask(mask: str | tuple[str, Any]) -> Any:
    if mask == "none":
        return variant("none", None, NnMaskType)
    if mask == "causal":
        return variant("causal", None, NnMaskType)
    if isinstance(mask, tuple):
        tag, payload = mask
        if tag == "segments":
            ids = _ref_name(payload["ids"])
            return variant("segments", EastStruct({"ids": ids, "causal": bool(payload.get("causal", False))}), NnMaskType)
        if tag == "key_sets":
            return variant(
                "key_sets",
                EastStruct({"ptr": _ref_name(payload["ptr"]), "keys": _ref_name(payload["keys"])}),
                NnMaskType,
            )
    raise ValueError(f"Unsupported mask spec: {mask!r}")


def _encode_attention_dropout(drop: str | tuple[str, float]) -> Any:
    if drop == "none":
        return variant("none", None, NnAttentionDropoutType)
    if isinstance(drop, tuple) and drop[0] in ("fused", "deterministic"):
        return variant(drop[0], float(drop[1]), NnAttentionDropoutType)
    raise ValueError(f"Unsupported attention dropout spec: {drop!r}")


def _ref_name(x: TensorRef | str) -> str:
    return x.name if isinstance(x, TensorRef) else str(x)


def param_spec(
    shape: Sequence[int],
    *,
    init: str | tuple[str, float] | None = None,
    trainable: bool = True,
    decay: float | None = None,
    lr_scale: float = 1.0,
) -> EastStruct:
    """Build an ``NnParamSpecType`` struct with sensible defaults."""
    dims = [int(d) for d in shape]
    if init is None:
        init = "xavier_uniform" if len(dims) >= 2 else "zeros"
    if decay is None:
        decay = 1.0 if len(dims) >= 2 else 0.0
    return EastStruct(
        {
            "shape": EastArray(IntegerType, dims),
            "init": _encode_init(init),
            "trainable": bool(trainable),
            "decay": float(decay),
            "lr_scale": float(lr_scale),
        }
    )


def run_config(
    *,
    device: str = "auto",
    seed: int = 0,
    training: bool = False,
    precision: str = "f32",
) -> EastStruct:
    """Build an ``NnRunConfigType`` struct with sensible defaults."""
    return EastStruct(
        {
            "device": variant(device, None, NnDeviceType),
            "seed": int(seed),
            "training": bool(training),
            "precision": variant(precision, None, NnPrecisionType),
        }
    )


def _to_validation(spec: str | tuple[str, str | None] | Mapping[str, Any]) -> EastStruct:
    if isinstance(spec, str):
        return EastStruct({"value": spec, "weight": none})
    if isinstance(spec, tuple):
        val, w = spec
        return EastStruct({"value": str(val), "weight": none if w is None else some(str(w))})
    w = spec.get("weight")
    return EastStruct({"value": str(spec["value"]), "weight": none if w is None else some(str(w))})


def train_config(
    *,
    loss: str,
    loss_weight: str | None = None,
    validation: str | tuple[str, str | None] | Mapping[str, Any] | None = None,
    metrics: Mapping[str, str | tuple[str, str | None] | Mapping[str, Any]] | None = None,
    lr: float = 1e-3,
    beta1: float = 0.9,
    beta2: float = 0.999,
    eps: float = 1e-8,
    weight_decay: float = 0.0,
    schedule: str | tuple[str, Mapping[str, Any]] = "constant",
    clip_norm: float | None = None,
    ema_decay: float | None = None,
    ema_warmup: bool = False,
    shuffle: bool = False,
    epochs: int = 1,
    patience: int | None = None,
    select: str = "best",
    grad_accum_steps: int = 1,
    precision: str = "f32",
    seed: int = 0,
    device: str = "auto",
    recompute: Iterable[str] = (),
    progress: int | None = None,
) -> EastStruct:
    """Build an ``NnTrainConfigType`` struct with sensible defaults for every optional field."""
    metrics_dict: EastDict = EastDict(
        StringType,
        NnValidationType,
        {str(k): _to_validation(v) for k, v in (metrics or {}).items()},
    )
    if schedule == "constant":
        sched_val = variant("constant", None, NnScheduleType)
    elif isinstance(schedule, tuple):
        stag, spayload = schedule
        if stag == "warmup_cosine":
            sched_val = variant(
                "warmup_cosine",
                EastStruct(
                    {
                        "warmup_steps": int(spayload["warmup_steps"]),
                        "min_lr": float(spayload.get("min_lr", 0.0)),
                        "unit": variant(str(spayload.get("unit", "step")), None, NnScheduleUnitType),
                    }
                ),
                NnScheduleType,
            )
        elif stag == "warmup_linear":
            sched_val = variant(
                "warmup_linear",
                EastStruct(
                    {
                        "warmup_steps": int(spayload["warmup_steps"]),
                        "unit": variant(str(spayload.get("unit", "step")), None, NnScheduleUnitType),
                    }
                ),
                NnScheduleType,
            )
        elif stag == "reduce_on_plateau":
            sched_val = variant(
                "reduce_on_plateau",
                EastStruct(
                    {
                        "factor": float(spayload["factor"]),
                        "patience": int(spayload["patience"]),
                        "min_lr": float(spayload.get("min_lr", 0.0)),
                        "threshold": float(spayload.get("threshold", 0.0)),
                    }
                ),
                NnScheduleType,
            )
        else:
            raise ValueError(f"Unsupported schedule: {schedule!r}")
    else:
        raise ValueError(f"Unsupported schedule: {schedule!r}")

    opt_val = variant(
        "adamw",
        EastStruct(
            {
                "lr": float(lr),
                "beta1": float(beta1),
                "beta2": float(beta2),
                "eps": float(eps),
                "weight_decay": float(weight_decay),
            }
        ),
        NnOptimizerType,
    )
    ema_val = none if ema_decay is None else some(EastStruct({"decay": float(ema_decay), "warmup": bool(ema_warmup)}))

    return EastStruct(
        {
            "loss": str(loss),
            "loss_weight": none if loss_weight is None else some(str(loss_weight)),
            "validation": none if validation is None else some(_to_validation(validation)),
            "metrics": metrics_dict,
            "optimizer": opt_val,
            "schedule": sched_val,
            "clip_norm": none if clip_norm is None else some(float(clip_norm)),
            "ema": ema_val,
            "shuffle": bool(shuffle),
            "epochs": int(epochs),
            "patience": none if patience is None else some(int(patience)),
            "select": variant(select, None, NnSelectType),
            "grad_accum_steps": int(grad_accum_steps),
            "precision": variant(precision, None, NnPrecisionType),
            "seed": int(seed),
            "device": variant(device, None, NnDeviceType),
            "recompute": EastSet(StringType, [str(m) for m in recompute]),
            "progress": none if progress is None else some(int(progress)),
        }
    )


class TensorRef:
    """Handle to an input, parameter, or node inside a :class:`NetBuilder`.

    Supports natural Python arithmetic operators (``+``, ``-``, ``*``, ``/``,
    ``//``, ``%``, ``**``, unary ``-``, ``abs``) and fluent method chaining
    (``.relu()``, ``.silu()``, ``.linear(...)``, ``.rms_norm(...)``, ``.mean(...)``).
    """

    def __init__(self, builder: NetBuilder, name: str, dtype: str | None = None) -> None:
        self.builder = builder
        self.name = name
        self.dtype = dtype

    def __str__(self) -> str:
        return self.name

    def __repr__(self) -> str:
        return f"TensorRef({self.name!r})"

    def _coerce(self, other: TensorRef | float | int | bool, *, force_dtype: str | None = None) -> TensorRef:
        if isinstance(other, TensorRef):
            return other
        if force_dtype is not None:
            return self.builder.constant(other, dtype=force_dtype)
        if isinstance(other, bool):
            return self.builder.constant(other, dtype="boolean")
        if isinstance(other, int):
            target = self.dtype if self.dtype in ("integer", "float64", "float") else "float"
            return self.builder.constant(other, dtype=target)
        target = "float64" if self.dtype == "float64" else "float"
        return self.builder.constant(other, dtype=target)

    def __add__(self, other: TensorRef | float | int) -> TensorRef:
        return self.builder.add(self, self._coerce(other))

    def __radd__(self, other: float | int) -> TensorRef:
        return self.builder.add(self._coerce(other), self)

    def __sub__(self, other: TensorRef | float | int) -> TensorRef:
        return self.builder.sub(self, self._coerce(other))

    def __rsub__(self, other: float | int) -> TensorRef:
        return self.builder.sub(self._coerce(other), self)

    def __mul__(self, other: TensorRef | float | int) -> TensorRef:
        return self.builder.mul(self, self._coerce(other))

    def __rmul__(self, other: float | int) -> TensorRef:
        return self.builder.mul(self._coerce(other), self)

    def __truediv__(self, other: TensorRef | float | int) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.div(self, self._coerce(other, force_dtype=dt))

    def __rtruediv__(self, other: float | int) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.div(self._coerce(other, force_dtype=dt), self)

    def __floordiv__(self, other: TensorRef | int) -> TensorRef:
        return self.builder.floor_div(self, self._coerce(other, force_dtype="integer"))

    def __mod__(self, other: TensorRef | float | int) -> TensorRef:
        return self.builder.remainder(self, self._coerce(other))

    def __pow__(self, other: TensorRef | float | int) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.pow(self, self._coerce(other, force_dtype=dt))

    def __neg__(self) -> TensorRef:
        return self.builder.neg(self)

    def __abs__(self) -> TensorRef:
        return self.builder.abs(self)

    # Fluent chaining helpers
    def relu(self, name: str | None = None) -> TensorRef:
        return self.builder.relu(self, name=name)

    def silu(self, name: str | None = None) -> TensorRef:
        return self.builder.silu(self, name=name)

    def gelu(self, approximate: str = "exact", name: str | None = None) -> TensorRef:
        return self.builder.gelu(self, approximate=approximate, name=name)

    def sigmoid(self, name: str | None = None) -> TensorRef:
        return self.builder.sigmoid(self, name=name)

    def tanh(self, name: str | None = None) -> TensorRef:
        return self.builder.tanh(self, name=name)

    def dropout(self, p: float, name: str | None = None) -> TensorRef:
        return self.builder.dropout(self, p, name=name)

    def reshape(self, *shape: int, name: str | None = None) -> TensorRef:
        return self.builder.reshape(self, list(shape), name=name)

    def cast(self, dtype: str, name: str | None = None) -> TensorRef:
        return self.builder.cast(self, dtype, name=name)

    def mean(self, axis: int = 0, name: str | None = None) -> TensorRef:
        return self.builder.mean(self, axis, name=name)

    def sum(self, axis: int = 0, name: str | None = None) -> TensorRef:
        return self.builder.sum(self, axis, name=name)

    def linear(self, in_dim: int, out_dim: int, **kwargs: Any) -> TensorRef:
        return self.builder.linear(self, in_dim, out_dim, **kwargs)

    def rms_norm(self, dim: int, **kwargs: Any) -> TensorRef:
        return self.builder.rms_norm(self, dim, **kwargs)

    def layer_norm(self, dim: int, **kwargs: Any) -> TensorRef:
        return self.builder.layer_norm(self, dim, **kwargs)

    def stop_gradient(self, name: str | None = None) -> TensorRef:
        return self.builder.stop_gradient(self, name=name)


class MultiOutputRef:
    """Handle returned by :meth:`NetBuilder.call` and :meth:`NetBuilder.loop`."""

    def __init__(self, builder: NetBuilder, name: str) -> None:
        self.builder = builder
        self.name = name

    def out(self, output_name: str) -> TensorRef:
        """Select one named output ``<node>.<output_name>``."""
        return TensorRef(self.builder, f"{self.name}.{output_name}")

    def __getitem__(self, output_name: str) -> TensorRef:
        return self.out(output_name)

    def single(self) -> TensorRef:
        """Refer to the bare node name when the module or loop has exactly one output."""
        return TensorRef(self.builder, self.name)


class NetBuilder:
    """Fluent graph builder that emits plain ``NetType`` ``EastStruct`` values."""

    def __init__(self) -> None:
        self._inputs: dict[str, EastStruct] = {}
        self._params: dict[str, EastStruct] = {}
        self._modules: dict[str, EastStruct] = {}
        self._nodes: list[EastStruct] = []
        self._used: set[str] = set()
        self._counter = 0

    def _fresh(self, hint: str, explicit: str | None = None) -> str:
        if explicit is not None:
            if explicit in self._used:
                raise ValueError(f"NetBuilder: duplicate name '{explicit}'")
            self._used.add(explicit)
            return explicit
        candidate = f"{hint}_{self._counter}"
        self._counter += 1
        while candidate in self._used:
            candidate = f"{hint}_{self._counter}"
            self._counter += 1
        self._used.add(candidate)
        return candidate

    def _emit(
        self, hint: str, tag: str, payload: dict[str, Any], name: str | None = None, *, dtype: str | None = None,
    ) -> TensorRef:
        node_name = self._fresh(hint, name)
        # Note: NetType nodes are validated by build(); variant tag + struct payload
        self._nodes.append(EastStruct({"name": node_name, "op": variant(tag, EastStruct(payload))}))
        return TensorRef(self, node_name, dtype=dtype)

    def input(self, name: str, rank: int, dtype: str = "float") -> TensorRef:
        """Declare a network input."""
        if name in self._used:
            raise ValueError(f"NetBuilder: duplicate name '{name}'")
        self._used.add(name)
        self._inputs[name] = EastStruct({"dtype": variant(dtype, None, NnDTypeType), "rank": int(rank)})
        return TensorRef(self, name, dtype=dtype)

    def param(
        self,
        name: str,
        shape: Sequence[int],
        *,
        init: str | tuple[str, float] | None = None,
        trainable: bool = True,
        decay: float | None = None,
        lr_scale: float = 1.0,
    ) -> TensorRef:
        """Declare a parameter tensor."""
        if name in self._used:
            raise ValueError(f"NetBuilder: duplicate name '{name}'")
        self._used.add(name)
        self._params[name] = param_spec(shape, init=init, trainable=trainable, decay=decay, lr_scale=lr_scale)
        return TensorRef(self, name, dtype="float")

    def module(self, name: str, net_or_fn: EastStruct | Callable[[NetBuilder], Mapping[str, TensorRef | str]]) -> NetBuilder:
        """Register a reusable sub-module by name."""
        if callable(net_or_fn):
            sub = NetBuilder()
            outs = net_or_fn(sub)
            self._modules[name] = sub.build(outs)
        else:
            self._modules[name] = net_or_fn
        return self

    def build(self, outputs: Mapping[str, TensorRef | str]) -> EastStruct:
        """Finalise and return an ``EastStruct`` conforming to ``NetType``."""
        raw = {
            "inputs": EastDict(StringType, NnInputSpecType, self._inputs),
            "params": EastDict(StringType, NnParamSpecType, self._params),
            "modules": EastDict(StringType, NetType, self._modules),
            "nodes": self._nodes,
            "outputs": EastDict(StringType, StringType, {str(k): _ref_name(v) for k, v in outputs.items()}),
        }
        result = coerce_to(raw, NetType)
        assert isinstance(result, EastStruct)
        return result

    # ---- Indexing and layout ------------------------------------------------

    def gather(self, table: TensorRef | str, index: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("gather", "gather", {"table": _ref_name(table), "index": _ref_name(index)}, name)

    def take_along(self, x: TensorRef | str, index: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("take_along", "take_along", {"x": _ref_name(x), "index": _ref_name(index), "axis": int(axis)}, name)

    def mask_select(self, x: TensorRef | str, mask: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("mask_select", "mask_select", {"x": _ref_name(x), "mask": _ref_name(mask)}, name)

    def mask_indices(self, mask: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("mask_indices", "mask_indices", {"mask": _ref_name(mask)}, name)

    def repeat(self, x: TensorRef | str, counts: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("repeat", "repeat", {"x": _ref_name(x), "counts": _ref_name(counts)}, name)

    def range(self, start: int, stop: TensorRef | str, step: int = 1, name: str | None = None) -> TensorRef:
        return self._emit(
            "range", "range", {"start": int(start), "stop": _ref_name(stop), "step": int(step)}, name, dtype="integer",
        )

    def searchsorted(
        self, sorted_t: TensorRef | str, values: TensorRef | str, right: bool = False, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "searchsorted", "searchsorted", {"sorted": _ref_name(sorted_t), "values": _ref_name(values), "right": bool(right)}, name,
        )

    def embedding_bag(
        self,
        table: TensorRef | str,
        index: TensorRef | str,
        segments: TensorRef | str,
        size: TensorRef | str,
        *,
        weights: TensorRef | str | None = None,
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "embedding_bag",
            "embedding_bag",
            {
                "table": _ref_name(table),
                "index": _ref_name(index),
                "weights": none if weights is None else some(_ref_name(weights)),
                "segments": _ref_name(segments),
                "size": _ref_name(size),
            },
            name,
        )

    def segment_reduce(
        self, x: TensorRef | str, segments: TensorRef | str, size: TensorRef | str, reduce: str, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "segment_reduce",
            "segment_reduce",
            {
                "x": _ref_name(x),
                "segments": _ref_name(segments),
                "size": _ref_name(size),
                "reduce": variant(reduce, None, NnReduceType),
            },
            name,
        )

    def segment_softmax(self, x: TensorRef | str, segments: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("segment_softmax", "segment_softmax", {"x": _ref_name(x), "segments": _ref_name(segments)}, name)

    def segment_log_softmax(self, x: TensorRef | str, segments: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("segment_log_softmax", "segment_log_softmax", {"x": _ref_name(x), "segments": _ref_name(segments)}, name)

    def scatter_add(self, x: TensorRef | str, index: TensorRef | str, size: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("scatter_add", "scatter_add", {"x": _ref_name(x), "index": _ref_name(index), "size": _ref_name(size)}, name)

    def scatter_update(
        self, target: TensorRef | str, index: TensorRef | str, values: TensorRef | str, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "scatter_update",
            "scatter_update",
            {"target": _ref_name(target), "index": _ref_name(index), "values": _ref_name(values)},
            name,
        )

    def concat(self, inputs: Sequence[TensorRef | str], axis: int, name: str | None = None) -> TensorRef:
        return self._emit("concat", "concat", {"inputs": EastArray(StringType, [_ref_name(i) for i in inputs]), "axis": int(axis)}, name)

    def split(self, x: TensorRef | str, axis: int, sizes: Sequence[int], part: int, name: str | None = None) -> TensorRef:
        return self._emit(
            "split",
            "split",
            {"x": _ref_name(x), "axis": int(axis), "sizes": EastArray(IntegerType, [int(s) for s in sizes]), "part": int(part)},
            name,
        )

    def slice(
        self, x: TensorRef | str, axis: int, start: int, stop: int | None = None, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "slice",
            "slice",
            {"x": _ref_name(x), "axis": int(axis), "start": int(start), "stop": none if stop is None else some(int(stop))},
            name,
        )

    def pad(
        self, x: TensorRef | str, axis: int, before: int, after: int, mode: str = "zeros", name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "pad",
            "pad",
            {
                "x": _ref_name(x),
                "axis": int(axis),
                "before": int(before),
                "after": int(after),
                "mode": variant(mode, None, NnPadModeType),
            },
            name,
        )

    def reshape(self, x: TensorRef | str, shape: Sequence[int], name: str | None = None) -> TensorRef:
        return self._emit("reshape", "reshape", {"x": _ref_name(x), "shape": EastArray(IntegerType, [int(d) for d in shape])}, name)

    def permute(self, x: TensorRef | str, axes: Sequence[int], name: str | None = None) -> TensorRef:
        return self._emit("permute", "permute", {"x": _ref_name(x), "axes": EastArray(IntegerType, [int(d) for d in axes])}, name)

    def broadcast(self, x: TensorRef | str, like: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("broadcast", "broadcast", {"x": _ref_name(x), "like": _ref_name(like)}, name)

    def where(self, cond: TensorRef | str, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("where", "where", {"cond": _ref_name(cond), "a": _ref_name(a), "b": _ref_name(b)}, name)

    def constant(self, value: float | int | bool, dtype: str | None = None, name: str | None = None) -> TensorRef:
        if dtype == "float64":
            dt, val = "float64", variant("float64", float(value), NnConstantType)
        elif dtype == "boolean" or (dtype is None and isinstance(value, bool)):
            dt, val = "boolean", variant("boolean", bool(value), NnConstantType)
        elif dtype == "integer" or (dtype is None and isinstance(value, int)):
            dt, val = "integer", variant("integer", int(value), NnConstantType)
        else:
            dt, val = "float", variant("float", float(value), NnConstantType)
        return self._emit("const", "constant", {"value": val}, name, dtype=dt)

    def cast(self, x: TensorRef | str, dtype: str, name: str | None = None) -> TensorRef:
        return self._emit("cast", "cast", {"x": _ref_name(x), "dtype": variant(dtype, None, NnDTypeType)}, name, dtype=dtype)

    def shape_of(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("shape", "shape_of", {"x": _ref_name(x), "axis": int(axis)}, name, dtype="integer")

    # ---- Dense (low-level ops + auto-parameterised layers) ------------------

    def linear_op(
        self, x: TensorRef | str, weight: TensorRef | str, bias: TensorRef | str | None = None, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "linear",
            "linear",
            {"x": _ref_name(x), "weight": _ref_name(weight), "bias": none if bias is None else some(_ref_name(bias))},
            name,
        )

    def linear(
        self,
        x: TensorRef | str,
        in_dim: int,
        out_dim: int,
        *,
        name: str | None = None,
        bias: bool = True,
        init: str | tuple[str, float] = "xavier_uniform",
        bias_init: str | tuple[str, float] = "zeros",
        trainable: bool = True,
        decay: float = 1.0,
        bias_decay: float = 0.0,
        lr_scale: float = 1.0,
    ) -> TensorRef:
        prefix = name if name is not None else f"fc_{self._counter}"
        if name is None:
            self._counter += 1
        w = self.param(f"{prefix}_weight", [out_dim, in_dim], init=init, trainable=trainable, decay=decay, lr_scale=lr_scale)
        b = (
            self.param(f"{prefix}_bias", [out_dim], init=bias_init, trainable=trainable, decay=bias_decay, lr_scale=lr_scale)
            if bias
            else None
        )
        return self.linear_op(x, w, b, name=name)

    def einsum(self, subscripts: str, inputs: Sequence[TensorRef | str], name: str | None = None) -> TensorRef:
        return self._emit(
            "einsum", "einsum", {"subscripts": str(subscripts), "inputs": EastArray(StringType, [_ref_name(i) for i in inputs])}, name,
        )

    def conv1d_op(
        self,
        x: TensorRef | str,
        weight: TensorRef | str,
        *,
        bias: TensorRef | str | None = None,
        stride: int = 1,
        dilation: int = 1,
        groups: int = 1,
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "conv1d",
            "conv1d",
            {
                "x": _ref_name(x),
                "weight": _ref_name(weight),
                "bias": none if bias is None else some(_ref_name(bias)),
                "stride": int(stride),
                "dilation": int(dilation),
                "groups": int(groups),
            },
            name,
        )

    def conv2d_op(
        self,
        x: TensorRef | str,
        weight: TensorRef | str,
        *,
        bias: TensorRef | str | None = None,
        stride: tuple[int, int] | int = (1, 1),
        dilation: tuple[int, int] | int = (1, 1),
        groups: int = 1,
        name: str | None = None,
    ) -> TensorRef:
        st = (stride, stride) if isinstance(stride, int) else stride
        dl = (dilation, dilation) if isinstance(dilation, int) else dilation
        return self._emit(
            "conv2d",
            "conv2d",
            {
                "x": _ref_name(x),
                "weight": _ref_name(weight),
                "bias": none if bias is None else some(_ref_name(bias)),
                "stride": EastArray(IntegerType, [int(st[0]), int(st[1])]),
                "dilation": EastArray(IntegerType, [int(dl[0]), int(dl[1])]),
                "groups": int(groups),
            },
            name,
        )

    def avg_pool1d(self, x: TensorRef | str, kernel: int, stride: int | None = None, name: str | None = None) -> TensorRef:
        return self._emit("avg_pool1d", "avg_pool1d", {"x": _ref_name(x), "kernel": int(kernel), "stride": int(stride or kernel)}, name)

    def max_pool1d(self, x: TensorRef | str, kernel: int, stride: int | None = None, name: str | None = None) -> TensorRef:
        return self._emit("max_pool1d", "max_pool1d", {"x": _ref_name(x), "kernel": int(kernel), "stride": int(stride or kernel)}, name)

    def max_pool2d(
        self, x: TensorRef | str, kernel: tuple[int, int] | int, stride: tuple[int, int] | int | None = None, name: str | None = None,
    ) -> TensorRef:
        kn = (kernel, kernel) if isinstance(kernel, int) else kernel
        st = kn if stride is None else ((stride, stride) if isinstance(stride, int) else stride)
        return self._emit(
            "max_pool2d",
            "max_pool2d",
            {
                "x": _ref_name(x),
                "kernel": EastArray(IntegerType, [int(kn[0]), int(kn[1])]),
                "stride": EastArray(IntegerType, [int(st[0]), int(st[1])]),
            },
            name,
        )

    def upsample_nearest(self, x: TensorRef | str, scale: int, name: str | None = None) -> TensorRef:
        return self._emit("upsample_nearest", "upsample_nearest", {"x": _ref_name(x), "scale": int(scale)}, name)

    def upsample_linear(self, x: TensorRef | str, scale: int, name: str | None = None) -> TensorRef:
        return self._emit("upsample_linear", "upsample_linear", {"x": _ref_name(x), "scale": int(scale)}, name)

    def layer_norm_op(
        self,
        x: TensorRef | str,
        *,
        weight: TensorRef | str | None = None,
        bias: TensorRef | str | None = None,
        eps: float = 1e-5,
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "layer_norm",
            "layer_norm",
            {
                "x": _ref_name(x),
                "weight": none if weight is None else some(_ref_name(weight)),
                "bias": none if bias is None else some(_ref_name(bias)),
                "eps": float(eps),
            },
            name,
        )

    def layer_norm(
        self,
        x: TensorRef | str,
        dim: int,
        *,
        name: str | None = None,
        affine: bool = True,
        eps: float = 1e-5,
        trainable: bool = True,
        decay: float = 0.0,
        lr_scale: float = 1.0,
    ) -> TensorRef:
        prefix = name if name is not None else f"ln_{self._counter}"
        if name is None:
            self._counter += 1
        w = self.param(f"{prefix}_weight", [dim], init="ones", trainable=trainable, decay=decay, lr_scale=lr_scale) if affine else None
        b = self.param(f"{prefix}_bias", [dim], init="zeros", trainable=trainable, decay=decay, lr_scale=lr_scale) if affine else None
        return self.layer_norm_op(x, weight=w, bias=b, eps=eps, name=name)

    def rms_norm_op(
        self, x: TensorRef | str, *, weight: TensorRef | str | None = None, eps: float = 1e-6, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "rms_norm",
            "rms_norm",
            {"x": _ref_name(x), "weight": none if weight is None else some(_ref_name(weight)), "eps": float(eps)},
            name,
        )

    def rms_norm(
        self,
        x: TensorRef | str,
        dim: int,
        *,
        name: str | None = None,
        affine: bool = True,
        eps: float = 1e-6,
        trainable: bool = True,
        decay: float = 0.0,
        lr_scale: float = 1.0,
    ) -> TensorRef:
        prefix = name if name is not None else f"rmsn_{self._counter}"
        if name is None:
            self._counter += 1
        w = self.param(f"{prefix}_weight", [dim], init="ones", trainable=trainable, decay=decay, lr_scale=lr_scale) if affine else None
        return self.rms_norm_op(x, weight=w, eps=eps, name=name)

    def group_norm_op(
        self,
        x: TensorRef | str,
        groups: int,
        *,
        weight: TensorRef | str | None = None,
        bias: TensorRef | str | None = None,
        eps: float = 1e-5,
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "group_norm",
            "group_norm",
            {
                "x": _ref_name(x),
                "groups": int(groups),
                "weight": none if weight is None else some(_ref_name(weight)),
                "bias": none if bias is None else some(_ref_name(bias)),
                "eps": float(eps),
            },
            name,
        )

    # ---- Element-wise -------------------------------------------------------

    def _bin_dtype(self, a: TensorRef | str, b: TensorRef | str) -> str | None:
        da = a.dtype if isinstance(a, TensorRef) else None
        db = b.dtype if isinstance(b, TensorRef) else None
        if "float64" in (da, db):
            return "float64"
        return da or db

    def add(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("add", "add", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def sub(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("sub", "sub", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def mul(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("mul", "mul", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def div(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("div", "div", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def floor_div(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("floor_div", "floor_div", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="integer")

    def pow(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("pow", "pow", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def remainder(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("remainder", "remainder", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def maximum(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("maximum", "maximum", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def minimum(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("minimum", "minimum", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def neg(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("neg", "neg", {"x": _ref_name(x)}, name)

    def abs(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("abs", "abs", {"x": _ref_name(x)}, name)

    def floor(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("floor", "floor", {"x": _ref_name(x)}, name)

    def ceil(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("ceil", "ceil", {"x": _ref_name(x)}, name)

    def round(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("round", "round", {"x": _ref_name(x)}, name)

    def exp(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("exp", "exp", {"x": _ref_name(x)}, name)

    def expm1(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("expm1", "expm1", {"x": _ref_name(x)}, name)

    def log(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("log", "log", {"x": _ref_name(x)}, name)

    def log1p(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("log1p", "log1p", {"x": _ref_name(x)}, name)

    def sqrt(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("sqrt", "sqrt", {"x": _ref_name(x)}, name)

    def erf(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("erf", "erf", {"x": _ref_name(x)}, name)

    def lgamma(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("lgamma", "lgamma", {"x": _ref_name(x)}, name)

    def softplus(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("softplus", "softplus", {"x": _ref_name(x)}, name)

    def sigmoid(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("sigmoid", "sigmoid", {"x": _ref_name(x)}, name)

    def tanh(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("tanh", "tanh", {"x": _ref_name(x)}, name)

    def relu(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("relu", "relu", {"x": _ref_name(x)}, name)

    def gelu(self, x: TensorRef | str, approximate: str = "exact", name: str | None = None) -> TensorRef:
        return self._emit("gelu", "gelu", {"x": _ref_name(x), "approximate": variant(approximate, None, NnGeluType)}, name)

    def silu(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("silu", "silu", {"x": _ref_name(x)}, name)

    def clamp(self, x: TensorRef | str, min_val: float | None = None, max_val: float | None = None, name: str | None = None) -> TensorRef:
        return self._emit(
            "clamp",
            "clamp",
            {
                "x": _ref_name(x),
                "min": none if min_val is None else some(float(min_val)),
                "max": none if max_val is None else some(float(max_val)),
            },
            name,
        )

    def sin(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("sin", "sin", {"x": _ref_name(x)}, name)

    def cos(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("cos", "cos", {"x": _ref_name(x)}, name)

    def nan_to_num(
        self, x: TensorRef | str, *, nan: float = 0.0, posinf: float = 0.0, neginf: float = 0.0, name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "nan_to_num", "nan_to_num", {"x": _ref_name(x), "nan": float(nan), "posinf": float(posinf), "neginf": float(neginf)}, name,
        )

    def is_nan(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("is_nan", "is_nan", {"x": _ref_name(x)}, name)

    def is_finite(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("is_finite", "is_finite", {"x": _ref_name(x)}, name)

    def normal_cdf(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("normal_cdf", "normal_cdf", {"x": _ref_name(x)}, name)

    def log_normal_cdf(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("log_normal_cdf", "log_normal_cdf", {"x": _ref_name(x)}, name)

    def normal_quantile(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("normal_quantile", "normal_quantile", {"x": _ref_name(x)}, name)

    def log1mexp(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("log1mexp", "log1mexp", {"x": _ref_name(x)}, name)

    def eq(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("eq", "eq", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def ne(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("ne", "ne", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def lt(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("lt", "lt", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def le(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("le", "le", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def gt(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("gt", "gt", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def ge(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("ge", "ge", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def logical_not(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("logical_not", "logical_not", {"x": _ref_name(x)}, name)

    def logical_and(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("logical_and", "logical_and", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    def logical_or(self, a: TensorRef | str, b: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("logical_or", "logical_or", {"a": _ref_name(a), "b": _ref_name(b)}, name)

    # ---- Along an axis ------------------------------------------------------

    def sum(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("sum", "sum", {"x": _ref_name(x), "axis": int(axis)}, name)

    def mean(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("mean", "mean", {"x": _ref_name(x), "axis": int(axis)}, name)

    def max(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("max", "max", {"x": _ref_name(x), "axis": int(axis)}, name)

    def min(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("min", "min", {"x": _ref_name(x), "axis": int(axis)}, name)

    def logsumexp(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("logsumexp", "logsumexp", {"x": _ref_name(x), "axis": int(axis)}, name)

    def softmax(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("softmax", "softmax", {"x": _ref_name(x), "axis": int(axis)}, name)

    def log_softmax(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("log_softmax", "log_softmax", {"x": _ref_name(x), "axis": int(axis)}, name)

    def cumsum(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("cumsum", "cumsum", {"x": _ref_name(x), "axis": int(axis)}, name)

    def cummax(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("cummax", "cummax", {"x": _ref_name(x), "axis": int(axis)}, name)

    def cummin(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("cummin", "cummin", {"x": _ref_name(x), "axis": int(axis)}, name)

    def argmax(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("argmax", "argmax", {"x": _ref_name(x), "axis": int(axis)}, name)

    def argmin(self, x: TensorRef | str, axis: int, name: str | None = None) -> TensorRef:
        return self._emit("argmin", "argmin", {"x": _ref_name(x), "axis": int(axis)}, name)

    def argsort(self, x: TensorRef | str, axis: int, descending: bool = False, name: str | None = None) -> TensorRef:
        return self._emit("argsort", "argsort", {"x": _ref_name(x), "axis": int(axis), "descending": bool(descending)}, name)

    # ---- Attention ----------------------------------------------------------

    def attention(
        self,
        q: TensorRef | str,
        k: TensorRef | str,
        v: TensorRef | str,
        heads: int,
        *,
        mask: str | tuple[str, Any] = "none",
        bias: TensorRef | str | None = None,
        scale: float | None = None,
        dropout: str | tuple[str, float] = "none",
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "attn",
            "attention",
            {
                "q": _ref_name(q),
                "k": _ref_name(k),
                "v": _ref_name(v),
                "heads": int(heads),
                "mask": _encode_mask(mask),
                "bias": none if bias is None else some(_ref_name(bias)),
                "scale": none if scale is None else some(float(scale)),
                "dropout": _encode_attention_dropout(dropout),
            },
            name,
        )

    def rotary(
        self,
        x: TensorRef | str,
        positions: TensorRef | str,
        heads: int,
        *,
        base: float = 10000.0,
        convention: str = "halves",
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "rotary",
            "rotary",
            {
                "x": _ref_name(x),
                "positions": _ref_name(positions),
                "heads": int(heads),
                "base": float(base),
                "convention": variant(convention, None, NnRotaryType),
            },
            name,
        )

    # ---- Training and noise -------------------------------------------------

    def dropout(self, x: TensorRef | str, p: float, name: str | None = None) -> TensorRef:
        return self._emit("dropout", "dropout", {"x": _ref_name(x), "p": float(p)}, name)

    def stop_gradient(self, x: TensorRef | str, name: str | None = None) -> TensorRef:
        return self._emit("stop_grad", "stop_gradient", {"x": _ref_name(x)}, name)

    def random_normal(
        self,
        like: TensorRef | str,
        *,
        keys: TensorRef | str | None = None,
        dtype: str | None = None,
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "randn",
            "random_normal",
            {
                "like": _ref_name(like),
                "keys": none if keys is None else some(_ref_name(keys)),
                "dtype": none if dtype is None else some(EastVariant(dtype, None)),
            },
            name,
        )

    def random_uniform(
        self,
        like: TensorRef | str,
        *,
        keys: TensorRef | str | None = None,
        dtype: str | None = None,
        name: str | None = None,
    ) -> TensorRef:
        return self._emit(
            "randu",
            "random_uniform",
            {
                "like": _ref_name(like),
                "keys": none if keys is None else some(_ref_name(keys)),
                "dtype": none if dtype is None else some(EastVariant(dtype, None)),
            },
            name,
        )

    # ---- Structure ----------------------------------------------------------

    def call(
        self,
        module: str,
        prefix: str,
        inputs: Mapping[str, TensorRef | str],
        *,
        training: bool | None = None,
        precision: str | None = None,
        name: str | None = None,
    ) -> MultiOutputRef:
        ref = self._emit(
            "call",
            "call",
            {
                "module": str(module),
                "prefix": str(prefix),
                "inputs": EastDict(StringType, StringType, {str(k): _ref_name(v) for k, v in inputs.items()}),
                "training": none if training is None else some(bool(training)),
                "precision": none if precision is None else some(EastVariant(precision, None)),
            },
            name,
        )
        return MultiOutputRef(self, ref.name)

    def loop(
        self,
        body: EastStruct | Callable[[NetBuilder], Mapping[str, TensorRef | str]],
        carried: Mapping[str, TensorRef | str],
        *,
        inputs: Mapping[str, TensorRef | str] | None = None,
        step: str | None = None,
        steps: int | tuple[str, int],
        name: str | None = None,
    ) -> MultiOutputRef:
        if callable(body):
            sub = NetBuilder()
            body_net = sub.build(body(sub))
        else:
            body_net = body
        if isinstance(steps, tuple):
            stop_out, max_steps = steps
            steps_val = variant("until", EastStruct({"output": str(stop_out), "max": int(max_steps)}), NnStepsType)
        else:
            steps_val = variant("fixed", int(steps), NnStepsType)
        ref = self._emit(
            "loop",
            "loop",
            {
                "body": body_net,
                "carried": EastDict(StringType, StringType, {str(k): _ref_name(v) for k, v in carried.items()}),
                "inputs": EastDict(StringType, StringType, {str(k): _ref_name(v) for k, v in (inputs or {}).items()}),
                "step": none if step is None else some(str(step)),
                "steps": steps_val,
            },
            name,
        )
        return MultiOutputRef(self, ref.name)


__all__ = [
    "MultiOutputRef",
    "NetBuilder",
    "TensorRef",
    "param_spec",
    "run_config",
    "train_config",
]
