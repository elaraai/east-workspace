#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Strictly East-only fluent builder for ``NetType``, ``NnTrainConfigType``, ``NnRunConfigType``,
and ``NnValueType`` pack/unwrap helpers.

Every method emits pure East IR inside an ``@East.function`` body (zero Python
coercions or host-side containers), so networks whose topology, dimensions,
layer counts, or training/run configs depend on runtime inputs compile and run
natively on ``east-c`` (``east-c-datascience`` / ``libtorch``) as well as
``east-py``.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from typing import Any, cast

import numpy as np
from east import (
    ArrayExpression,
    ArrayType,
    BooleanExpression,
    BooleanType,
    DictExpression,
    DictType,
    East,
    EastArray,
    EastMatrix,
    EastType,
    EastVariant,
    EastVector,
    Expression,
    ExpressionError,
    FloatExpression,
    FloatType,
    IntegerExpression,
    IntegerType,
    MatrixExpression,
    MatrixType,
    OptionType,
    RecursiveExpression,
    SetExpression,
    SetType,
    StringExpression,
    StringType,
    StructExpression,
    VariantExpression,
    VectorExpression,
    VectorType,
    is_subtype,
    is_type_equal,
    none,
    some,
    variant,
)
from east.expression.libs import lib_function
from east.expression.statements import Block

from east_py_datascience.nn.types import (
    BooleanTensorType,
    IntegerTensorType,
    NetType,
    NnAttentionDropoutType,
    NnConstantType,
    NnDeviceType,
    NnDTypeType,
    NnEmaType,
    NnGeluType,
    NnInitType,
    NnInputSpecType,
    NnMaskType,
    NnNodeType,
    NnOptimizerType,
    NnOpType,
    NnPadModeType,
    NnParamSpecType,
    NnPrecisionType,
    NnReduceType,
    NnRotaryType,
    NnRunConfigType,
    NnScheduleType,
    NnScheduleUnitType,
    NnSelectType,
    NnStepsType,
    NnTrainConfigType,
    NnValidationType,
    NnValueType,
    TensorType,
)

# ---------------------------------------------------------------------------
# Pure East IR conversion helpers (never coerce expressions in Python)
# ---------------------------------------------------------------------------


def _as_int(v: Any) -> IntegerExpression:
    if isinstance(v, Expression):
        if v.east_type.type != "Integer":
            raise ExpressionError(f"Expected Integer expression, got {v.east_type.type}")
        return v  # type: ignore[return-value]
    if isinstance(v, bool) or not isinstance(v, int):
        raise TypeError(f"Expected int or IntegerExpression, got {type(v).__name__}")
    return East.value(v, IntegerType)


def _as_float(v: Any) -> FloatExpression:
    if isinstance(v, Expression):
        if v.east_type.type == "Float":
            return v  # type: ignore[return-value]
        raise ExpressionError(f"Expected Float expression, got {v.east_type.type}")
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise TypeError(f"Expected float, int, or FloatExpression, got {type(v).__name__}")
    return East.value(v, FloatType)


def _as_float_or_from_int(v: Any) -> FloatExpression:
    if isinstance(v, Expression):
        if v.east_type.type == "Float":
            return v  # type: ignore[return-value]
        if v.east_type.type == "Integer":
            return v.to_float()  # type: ignore[attr-defined,no-any-return]
        raise ExpressionError(f"Expected Float or Integer expression, got {v.east_type.type}")
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise TypeError(f"Expected float, int, or numeric Expression, got {type(v).__name__}")
    return East.value(v, FloatType)


def _as_bool(v: Any) -> BooleanExpression:
    if isinstance(v, Expression):
        if v.east_type.type != "Boolean":
            raise ExpressionError(f"Expected Boolean expression, got {v.east_type.type}")
        return v  # type: ignore[return-value]
    if not isinstance(v, bool):
        raise TypeError(f"Expected bool or BooleanExpression, got {type(v).__name__}")
    return East.value(v, BooleanType)


def _as_str(v: Any) -> StringExpression:
    if isinstance(v, TensorRef):
        return v.name
    if isinstance(v, Expression):
        if v.east_type.type != "String":
            raise ExpressionError(f"Expected String expression, got {v.east_type.type}")
        return v  # type: ignore[return-value]
    if not isinstance(v, str):
        raise TypeError(f"Expected str, StringExpression, or TensorRef, got {type(v).__name__}")
    return East.value(v, StringType)


def _ref_name(x: TensorRef | StringExpression | str) -> StringExpression:
    if isinstance(x, TensorRef):
        return x.name
    return _as_str(x)


def _as_int_array(v: Any) -> ArrayExpression:
    target = ArrayType(IntegerType)
    if isinstance(v, Expression):
        if not is_type_equal(v.east_type, target):
            raise ExpressionError(f"Expected Array<Integer> expression, got {v.east_type.type}")
        return v  # type: ignore[return-value]
    if isinstance(v, Sequence) and not isinstance(v, (str, bytes)):
        return East.value([_as_int(x) for x in v], target)
    raise TypeError(f"Expected Sequence[int | IntegerExpression] or ArrayExpression(Integer), got {type(v).__name__}")


def _as_str_array(v: Any) -> ArrayExpression:
    target = ArrayType(StringType)
    if isinstance(v, Expression):
        if not is_type_equal(v.east_type, target):
            raise ExpressionError(f"Expected Array<String> expression, got {v.east_type.type}")
        return v  # type: ignore[return-value]
    if isinstance(v, Sequence) and not isinstance(v, (str, bytes)):
        return East.value([_ref_name(x) for x in v], target)
    raise TypeError(f"Expected Sequence[TensorRef | StringExpression | str] or ArrayExpression(String), got {type(v).__name__}")


def _as_str_set(v: Any) -> SetExpression:
    target = SetType(StringType)
    if isinstance(v, Expression):
        if is_type_equal(v.east_type, target):
            return v  # type: ignore[return-value]
        if is_type_equal(v.east_type, ArrayType(StringType)):
            return v.to_set()  # type: ignore[attr-defined,no-any-return]
        raise ExpressionError(f"Expected Set<String> or Array<String> expression, got {v.east_type.type}")
    if isinstance(v, (str, bytes)):
        raise TypeError("Expected Iterable[str | StringExpression] or SetExpression(String), got str")
    # Pass as a list so East preserves deterministic ordering (#1459).
    return East.value([_as_str(x) for x in v], target)


def _as_ref_dict(v: Any) -> DictExpression:
    target = DictType(StringType, StringType)
    if isinstance(v, Expression):
        if not is_type_equal(v.east_type, target):
            raise ExpressionError(f"Expected Dict<String, String> expression, got {v.east_type.type}")
        return v  # type: ignore[return-value]
    if isinstance(v, Mapping):
        return East.value({str(k): _ref_name(val) for k, val in v.items()}, target)
    raise TypeError(f"Expected Mapping or DictExpression(String, String), got {type(v).__name__}")


def _variant_expr(tag: str, val: Any, typ: EastType) -> VariantExpression:
    return East.value(variant(tag, cast(Any, val)), typ)


def _some_expr(val: Any, typ: EastType) -> VariantExpression:
    return East.value(some(cast(Any, val)), typ)


def _as_enum(v: Any, typ: EastType) -> VariantExpression:
    if isinstance(v, Expression):
        return East.as_(v, typ)
    if isinstance(v, EastVariant):
        return East.value(v, typ)
    if isinstance(v, str):
        return _variant_expr(v, None, typ)
    raise TypeError(f"Expected str or {typ.type} expression, got {type(v).__name__}")


def _as_option(v: Any, inner_typ: EastType, convert: Callable[[Any], Expression]) -> VariantExpression:
    opt_typ = OptionType(inner_typ)
    if v is None:
        return East.value(none, opt_typ)
    if isinstance(v, Expression):
        if is_subtype(v.east_type, opt_typ):
            return East.as_(v, opt_typ)
        return _some_expr(convert(v), opt_typ)
    if isinstance(v, EastVariant) and v.type in ("none", "some"):
        if v.type == "none":
            return East.value(none, opt_typ)
        return _some_expr(convert(v.value), opt_typ)
    return _some_expr(convert(v), opt_typ)


def _as_init(init: Any) -> VariantExpression:
    if isinstance(init, Expression):
        return East.as_(init, NnInitType)
    if isinstance(init, EastVariant):
        return East.value(init, NnInitType)
    if isinstance(init, str):
        return _variant_expr(init, None, NnInitType)
    if isinstance(init, tuple) and len(init) == 2:
        tag, arg = init
        return _variant_expr(tag, _as_float(arg), NnInitType)
    raise ValueError(f"Unsupported init spec: {init!r}")


def _as_mask(mask: Any) -> VariantExpression:
    if isinstance(mask, Expression):
        return East.as_(mask, NnMaskType)
    if isinstance(mask, EastVariant):
        return East.value(mask, NnMaskType)
    if mask in ("none", "causal"):
        return _variant_expr(mask, None, NnMaskType)
    if isinstance(mask, tuple) and len(mask) == 2:
        tag, payload = mask
        if tag == "segments":
            return _variant_expr(
                "segments",
                {"ids": _ref_name(payload["ids"]), "causal": _as_bool(payload.get("causal", False))},
                NnMaskType,
            )
        if tag == "key_sets":
            return _variant_expr(
                "key_sets",
                {"ptr": _ref_name(payload["ptr"]), "keys": _ref_name(payload["keys"])},
                NnMaskType,
            )
    raise ValueError(f"Unsupported mask spec: {mask!r}")


def _as_attention_dropout(drop: Any) -> VariantExpression:
    if isinstance(drop, Expression):
        return East.as_(drop, NnAttentionDropoutType)
    if isinstance(drop, EastVariant):
        return East.value(drop, NnAttentionDropoutType)
    if drop == "none":
        return _variant_expr(drop, None, NnAttentionDropoutType)
    if isinstance(drop, tuple) and len(drop) == 2 and drop[0] in ("fused", "deterministic"):
        return _variant_expr(drop[0], _as_float(drop[1]), NnAttentionDropoutType)
    raise ValueError(f"Unsupported attention dropout spec: {drop!r}")


def _as_validation(spec: Any) -> StructExpression:
    if isinstance(spec, Expression):
        if is_subtype(spec.east_type, NnValidationType):
            return East.as_(spec, NnValidationType)
        if spec.east_type.type == "String":
            return East.value({"value": spec, "weight": East.value(none, OptionType(StringType))}, NnValidationType)
        raise ExpressionError(f"Expected NnValidationType or String expression, got {spec.east_type.type}")
    if isinstance(spec, TensorRef):
        return East.value({"value": spec.name, "weight": East.value(none, OptionType(StringType))}, NnValidationType)
    if isinstance(spec, str):
        return East.value({"value": _as_str(spec), "weight": East.value(none, OptionType(StringType))}, NnValidationType)
    if isinstance(spec, tuple) and len(spec) == 2:
        val, w = spec
        return East.value({"value": _ref_name(val), "weight": _as_option(w, StringType, _ref_name)}, NnValidationType)
    if isinstance(spec, Mapping):
        return East.value(
            {"value": _ref_name(spec["value"]), "weight": _as_option(spec.get("weight"), StringType, _ref_name)},
            NnValidationType,
        )
    raise ValueError(f"Unsupported validation spec: {spec!r}")


def _as_schedule(schedule: Any) -> VariantExpression:
    if isinstance(schedule, Expression):
        return East.as_(schedule, NnScheduleType)
    if isinstance(schedule, EastVariant):
        return East.value(schedule, NnScheduleType)
    if schedule == "constant":
        return _variant_expr("constant", None, NnScheduleType)
    if isinstance(schedule, tuple) and len(schedule) == 2:
        stag, spayload = schedule
        if stag == "warmup_cosine":
            return _variant_expr(
                "warmup_cosine",
                {
                    "warmup_steps": _as_int(spayload["warmup_steps"]),
                    "min_lr": _as_float(spayload.get("min_lr", 0.0)),
                    "unit": _as_enum(spayload.get("unit", "step"), NnScheduleUnitType),
                },
                NnScheduleType,
            )
        if stag == "warmup_linear":
            return _variant_expr(
                "warmup_linear",
                {
                    "warmup_steps": _as_int(spayload["warmup_steps"]),
                    "unit": _as_enum(spayload.get("unit", "step"), NnScheduleUnitType),
                },
                NnScheduleType,
            )
        if stag == "reduce_on_plateau":
            return _variant_expr(
                "reduce_on_plateau",
                {
                    "factor": _as_float(spayload["factor"]),
                    "patience": _as_int(spayload["patience"]),
                    "min_lr": _as_float(spayload.get("min_lr", 0.0)),
                    "threshold": _as_float(spayload.get("threshold", 0.0)),
                },
                NnScheduleType,
            )
    raise ValueError(f"Unsupported schedule: {schedule!r}")


def _as_ema_struct(v: Any) -> StructExpression:
    if isinstance(v, Expression):
        return East.as_(v, NnEmaType)
    if isinstance(v, Mapping):
        return East.value(
            {"decay": _as_float(v["decay"]), "warmup": _as_bool(v.get("warmup", False))},
            NnEmaType,
        )
    raise ValueError(f"Unsupported ema spec: {v!r}")


def _as_steps(steps: Any) -> VariantExpression:
    if isinstance(steps, Expression):
        if is_subtype(steps.east_type, NnStepsType):
            return East.as_(steps, NnStepsType)
        if steps.east_type.type == "Integer":
            return _variant_expr("fixed", steps, NnStepsType)
        raise ExpressionError(f"Expected NnStepsType or Integer expression, got {steps.east_type.type}")
    if isinstance(steps, EastVariant):
        return East.value(steps, NnStepsType)
    if isinstance(steps, tuple) and len(steps) == 2:
        stop_out, max_steps = steps
        return _variant_expr("until", {"output": _as_str(stop_out), "max": _as_int(max_steps)}, NnStepsType)
    return _variant_expr("fixed", _as_int(steps), NnStepsType)


def _as_int_pair(v: Any, b: Block) -> ArrayExpression:
    target = ArrayType(IntegerType)
    if isinstance(v, Expression):
        if is_type_equal(v.east_type, target):
            return v  # type: ignore[return-value]
        if v.east_type.type == "Integer":
            s = b.const(v, IntegerType)
            return East.value([s, s], target)
        raise ExpressionError(f"Expected Integer or Array<Integer> expression, got {v.east_type.type}")
    if isinstance(v, int) and not isinstance(v, bool):
        return East.value([v, v], target)
    if isinstance(v, Sequence) and not isinstance(v, (str, bytes)) and len(v) == 2:
        return East.value([_as_int(v[0]), _as_int(v[1])], target)
    raise TypeError(f"Expected int, IntegerExpression, 2-tuple, or ArrayExpression(Integer), got {type(v).__name__}")


def _as_constant_value(value: Any, dtype: Any) -> tuple[VariantExpression, str | None]:
    if isinstance(value, Expression) and is_subtype(value.east_type, NnConstantType):
        return East.as_(value, NnConstantType), None
    if isinstance(value, EastVariant) and value.type in ("float", "float64", "integer", "boolean"):
        return East.value(value, NnConstantType), value.type
    if dtype == "float64":
        return _variant_expr("float64", _as_float_or_from_int(value), NnConstantType), "float64"
    if dtype == "float":
        return _variant_expr("float", _as_float_or_from_int(value), NnConstantType), "float"
    if dtype == "integer":
        return _variant_expr("integer", _as_int(value), NnConstantType), "integer"
    if dtype == "boolean":
        return _variant_expr("boolean", _as_bool(value), NnConstantType), "boolean"
    if dtype is None:
        if isinstance(value, Expression):
            et = value.east_type.type
            if et == "Boolean":
                return _variant_expr("boolean", value, NnConstantType), "boolean"
            if et == "Integer":
                return _variant_expr("integer", value, NnConstantType), "integer"
            if et == "Float":
                return _variant_expr("float", value, NnConstantType), "float"
            raise ExpressionError(f"constant() cannot infer NnDType from East type {et}")
        if isinstance(value, bool):
            return _variant_expr("boolean", value, NnConstantType), "boolean"
        if isinstance(value, int):
            return _variant_expr("integer", value, NnConstantType), "integer"
        return _variant_expr("float", _as_float(value), NnConstantType), "float"
    raise ValueError(f"Unsupported constant dtype: {dtype!r}")


# ---------------------------------------------------------------------------
# Pure East config builders (NnParamSpecType, NnRunConfigType, NnTrainConfigType)
# ---------------------------------------------------------------------------


def param_spec(
    shape: Sequence[int | IntegerExpression] | ArrayExpression,
    *,
    init: str | tuple[str, float | FloatExpression] | VariantExpression | EastVariant | None = None,
    trainable: bool | BooleanExpression = True,
    decay: float | int | FloatExpression | None = None,
    lr_scale: float | int | FloatExpression = 1.0,
) -> StructExpression:
    """Build an ``NnParamSpecType`` East expression with sensible defaults.

    Accepts Python literals or East expressions for every field, including a
    dynamic ``ArrayExpression(IntegerType)`` for ``shape``.
    """
    shape_expr = _as_int_array(shape)
    if isinstance(shape, Expression) and (init is None or decay is None):
        return East.let(
            shape_expr,
            lambda _b, s: East.value(
                {
                    "shape": s,
                    "init": (
                        East.if_else(
                            s.size() >= 2,
                            East.value(variant("xavier_uniform", None), NnInitType),
                            East.value(variant("zeros", None), NnInitType),
                        )
                        if init is None
                        else _as_init(init)
                    ),
                    "trainable": _as_bool(trainable),
                    "decay": (
                        East.if_else(s.size() >= 2, 1.0, 0.0)
                        if decay is None
                        else _as_float(decay)
                    ),
                    "lr_scale": _as_float(lr_scale),
                },
                NnParamSpecType,
            ),
        )
    is_matrix_or_higher = not isinstance(shape, Expression) and len(shape) >= 2
    init_expr = _as_init(("xavier_uniform" if is_matrix_or_higher else "zeros") if init is None else init)
    decay_expr = _as_float((1.0 if is_matrix_or_higher else 0.0) if decay is None else decay)
    return East.value(
        {
            "shape": shape_expr,
            "init": init_expr,
            "trainable": _as_bool(trainable),
            "decay": decay_expr,
            "lr_scale": _as_float(lr_scale),
        },
        NnParamSpecType,
    )


def run_config(
    *,
    device: str | VariantExpression | EastVariant = "auto",
    seed: int | IntegerExpression = 0,
    training: bool | BooleanExpression = False,
    precision: str | VariantExpression | EastVariant = "f32",
) -> StructExpression:
    """Build an ``NnRunConfigType`` East expression with sensible defaults.

    Every field accepts either a Python literal or an already-typed East expression.
    """
    return East.value(
        {
            "device": _as_enum(device, NnDeviceType),
            "seed": _as_int(seed),
            "training": _as_bool(training),
            "precision": _as_enum(precision, NnPrecisionType),
        },
        NnRunConfigType,
    )


def train_config(
    *,
    loss: TensorRef | StringExpression | str,
    loss_weight: TensorRef | StringExpression | VariantExpression | str | None = None,
    validation: Any = None,
    metrics: Mapping[str, Any] | DictExpression | None = None,
    optimizer: VariantExpression | EastVariant | None = None,
    lr: float | int | FloatExpression = 1e-3,
    beta1: float | int | FloatExpression = 0.9,
    beta2: float | int | FloatExpression = 0.999,
    eps: float | int | FloatExpression = 1e-8,
    weight_decay: float | int | FloatExpression = 0.0,
    schedule: Any = "constant",
    clip_norm: float | int | FloatExpression | VariantExpression | None = None,
    ema: Mapping[str, Any] | StructExpression | VariantExpression | None = None,
    ema_decay: float | int | FloatExpression | VariantExpression | None = None,
    ema_warmup: bool | BooleanExpression = False,
    shuffle: bool | BooleanExpression = False,
    epochs: int | IntegerExpression = 1,
    patience: int | IntegerExpression | VariantExpression | None = None,
    select: str | VariantExpression | EastVariant = "best",
    grad_accum_steps: int | IntegerExpression = 1,
    precision: str | VariantExpression | EastVariant = "f32",
    seed: int | IntegerExpression = 0,
    device: str | VariantExpression | EastVariant = "auto",
    recompute: Iterable[str | StringExpression] | SetExpression | ArrayExpression = (),
    progress: int | IntegerExpression | VariantExpression | None = None,
) -> StructExpression:
    """Build an ``NnTrainConfigType`` East expression with sensible defaults.

    Every enum, optional, scalar, and collection field accepts either a Python
    literal/shorthand or an already-typed East expression.
    """
    metrics_typ = DictType(StringType, NnValidationType)
    if metrics is None:
        metrics_expr: DictExpression = East.value({}, metrics_typ)
    elif isinstance(metrics, Expression):
        if not is_type_equal(metrics.east_type, metrics_typ):
            raise ExpressionError(f"Expected Dict<String, NnValidationType>, got {metrics.east_type.type}")
        metrics_expr = metrics  # type: ignore[assignment]
    else:
        metrics_expr = East.value({str(k): _as_validation(v) for k, v in metrics.items()}, metrics_typ)

    if optimizer is not None:
        opt_expr = East.as_(optimizer, NnOptimizerType) if isinstance(optimizer, Expression) else East.value(optimizer, NnOptimizerType)
    else:
        opt_expr = _variant_expr(
            "adamw",
            {
                "lr": _as_float(lr),
                "beta1": _as_float(beta1),
                "beta2": _as_float(beta2),
                "eps": _as_float(eps),
                "weight_decay": _as_float(weight_decay),
            },
            NnOptimizerType,
        )

    if ema is not None and ema_decay is not None:
        raise ValueError("train_config: pass either `ema` or `ema_decay`, not both")
    if ema is not None:
        ema_expr = _as_option(ema, NnEmaType, _as_ema_struct)
    elif ema_decay is None:
        ema_expr = East.value(none, OptionType(NnEmaType))
    elif isinstance(ema_decay, Expression) and is_subtype(ema_decay.east_type, OptionType(FloatType)):
        wu = _as_bool(ema_warmup)
        ema_expr = East.as_(ema_decay, OptionType(FloatType)).match(
            {
                "none": lambda _b, _n: East.value(none, OptionType(NnEmaType)),
                "some": lambda _b, d: _some_expr({"decay": d, "warmup": wu}, OptionType(NnEmaType)),
            }
        )  # type: ignore[assignment]
    else:
        ema_expr = _some_expr({"decay": _as_float(ema_decay), "warmup": _as_bool(ema_warmup)}, OptionType(NnEmaType))

    return East.value(
        {
            "loss": _ref_name(loss),
            "loss_weight": _as_option(loss_weight, StringType, _ref_name),
            "validation": _as_option(validation, NnValidationType, _as_validation),
            "metrics": metrics_expr,
            "optimizer": opt_expr,
            "schedule": _as_schedule(schedule),
            "clip_norm": _as_option(clip_norm, FloatType, _as_float),
            "ema": ema_expr,
            "shuffle": _as_bool(shuffle),
            "epochs": _as_int(epochs),
            "patience": _as_option(patience, IntegerType, _as_int),
            "select": _as_enum(select, NnSelectType),
            "grad_accum_steps": _as_int(grad_accum_steps),
            "precision": _as_enum(precision, NnPrecisionType),
            "seed": _as_int(seed),
            "device": _as_enum(device, NnDeviceType),
            "recompute": _as_str_set(recompute),
            "progress": _as_option(progress, IntegerType, _as_int),
        },
        NnTrainConfigType,
    )


# ---------------------------------------------------------------------------
# NnValueType pack / unwrap East functions (usable traced & eagerly)
# ---------------------------------------------------------------------------


def _make_packers(tag: str, elem_type: EastType) -> tuple[Any, Any, Any, Any, Any]:
    @lib_function([VectorType(elem_type)], NnValueType)
    def _pack_vec(b: Any, v: Any) -> Any:
        del b
        return _variant_expr(tag, {"shape": [v.length()], "data": v}, NnValueType)

    @lib_function([VectorType(elem_type), ArrayType(IntegerType)], NnValueType)
    def _pack_vec_shape(b: Any, v: Any, shape: Any) -> Any:
        del b
        return _variant_expr(tag, {"shape": shape, "data": v}, NnValueType)

    @lib_function([MatrixType(elem_type)], NnValueType)
    def _pack_mat(b: Any, m: Any) -> Any:
        del b
        return _variant_expr(tag, {"shape": [m.rows(), m.cols()], "data": m.to_vector()}, NnValueType)

    @lib_function([MatrixType(elem_type), ArrayType(IntegerType)], NnValueType)
    def _pack_mat_shape(b: Any, m: Any, shape: Any) -> Any:
        del b
        return _variant_expr(tag, {"shape": shape, "data": m.to_vector()}, NnValueType)

    @lib_function([elem_type], NnValueType)
    def _pack_scalar(b: Any, x: Any) -> Any:
        del b
        return _variant_expr(tag, {"shape": [], "data": East.Vector.fill(elem_type, 1, x)}, NnValueType)

    return _pack_vec, _pack_vec_shape, _pack_mat, _pack_mat_shape, _pack_scalar


_PACK_FLOAT = _make_packers("float", FloatType)
_PACK_FLOAT64 = _make_packers("float64", FloatType)
_PACK_INT = _make_packers("integer", IntegerType)
_PACK_BOOL = _make_packers("boolean", BooleanType)


def _pack_dispatch(
    packers: tuple[Any, Any, Any, Any, Any],
    elem_type: EastType,
    fn_name: str,
    data: Any,
    shape: Any = None,
) -> Any:
    pack_vec, pack_vec_shape, pack_mat, pack_mat_shape, pack_scalar = packers
    if isinstance(data, Expression):
        shape_arg = None if shape is None else _as_int_array(shape)
        if isinstance(data, MatrixExpression) or data.east_type.type == "Matrix":
            if data.east_type.value != elem_type:
                raise ExpressionError(f"{fn_name}: expected Matrix<{elem_type.type}>, got Matrix<{data.east_type.value.type}>")
            return pack_mat(data) if shape_arg is None else pack_mat_shape(data, shape_arg)
        if isinstance(data, VectorExpression) or data.east_type.type == "Vector":
            if data.east_type.value != elem_type:
                raise ExpressionError(f"{fn_name}: expected Vector<{elem_type.type}>, got Vector<{data.east_type.value.type}>")
            return pack_vec(data) if shape_arg is None else pack_vec_shape(data, shape_arg)
        if data.east_type == elem_type:
            if shape_arg is not None:
                return pack_vec_shape(East.Vector.fill(elem_type, 1, data), shape_arg)
            return pack_scalar(data)
        raise ExpressionError(
            f"{fn_name}: expected Vector<{elem_type.type}>, Matrix<{elem_type.type}>, or {elem_type.type}, "
            f"got {data.east_type.type}"
        )

    # Eager call on East values / Python scalars — delegates to the compiled East functions.
    eager_shape = (
        None
        if shape is None
        else (shape if isinstance(shape, EastArray) else EastArray(IntegerType, [int(s) for s in shape]))
    )
    if isinstance(data, EastMatrix):
        return pack_mat(data) if eager_shape is None else pack_mat_shape(data, eager_shape)
    if isinstance(data, EastVector):
        return pack_vec(data) if eager_shape is None else pack_vec_shape(data, eager_shape)
    if elem_type == BooleanType and isinstance(data, bool):
        return (
            pack_scalar(data)
            if eager_shape is None
            else pack_vec_shape(EastVector(BooleanType, np.array([data], dtype=np.bool_)), eager_shape)
        )
    if elem_type == IntegerType and isinstance(data, int) and not isinstance(data, bool):
        return (
            pack_scalar(data)
            if eager_shape is None
            else pack_vec_shape(EastVector(IntegerType, np.array([data], dtype=np.int64)), eager_shape)
        )
    if elem_type == FloatType and isinstance(data, (int, float)) and not isinstance(data, bool):
        val = float(data)
        return (
            pack_scalar(val)
            if eager_shape is None
            else pack_vec_shape(EastVector(FloatType, np.array([val], dtype=np.float64)), eager_shape)
        )
    raise TypeError(f"{fn_name}: unsupported data of type {type(data).__name__}")


def pack_float(data: Any, shape: Sequence[int | IntegerExpression] | ArrayExpression | None = None) -> Any:
    """Pack a ``Vector<Float>``, ``Matrix<Float>``, or ``Float`` scalar into ``NnValueType`` (``float`` case).

    Defaults ``shape`` to ``[length]`` for a vector, ``[rows, cols]`` for a matrix,
    or ``[]`` for a scalar; pass an explicit ``shape`` for higher-rank tensors.
    """
    return _pack_dispatch(_PACK_FLOAT, FloatType, "pack_float", data, shape)


def pack_float64(data: Any, shape: Sequence[int | IntegerExpression] | ArrayExpression | None = None) -> Any:
    """Pack a ``Vector<Float>``, ``Matrix<Float>``, or ``Float`` scalar into ``NnValueType`` (``float64`` case)."""
    return _pack_dispatch(_PACK_FLOAT64, FloatType, "pack_float64", data, shape)


def pack_int(data: Any, shape: Sequence[int | IntegerExpression] | ArrayExpression | None = None) -> Any:
    """Pack a ``Vector<Integer>``, ``Matrix<Integer>``, or ``Integer`` scalar into ``NnValueType`` (``integer`` case)."""
    return _pack_dispatch(_PACK_INT, IntegerType, "pack_int", data, shape)


def pack_bool(data: Any, shape: Sequence[int | IntegerExpression] | ArrayExpression | None = None) -> Any:
    """Pack a ``Vector<Boolean>``, ``Matrix<Boolean>``, or ``Boolean`` scalar into ``NnValueType`` (``boolean`` case)."""
    return _pack_dispatch(_PACK_BOOL, BooleanType, "pack_bool", data, shape)


def _make_unwrap(tag: str, tensor_type: EastType, fn_name: str) -> Any:
    def _err(got: str) -> Callable[[Any, Any], Any]:
        return lambda _b, _t: East.error(f"{fn_name}: expected '{tag}' tensor, got '{got}'")

    @lib_function([NnValueType], tensor_type)
    def _fn(b: Any, v: Any) -> Any:
        del b
        cases: dict[str, Callable[[Any, Any], Any]] = {
            c: ((lambda _b, t: t) if c == tag else _err(c))
            for c in ("float", "float64", "integer", "boolean")
        }
        return v.match(cases)

    _fn.__name__ = fn_name
    return _fn


def _make_unwrap_vector(elem_type: EastType, unwrap_fn: Any, fn_name: str) -> Any:
    @lib_function([NnValueType], VectorType(elem_type))
    def _fn(b: Any, v: Any) -> Any:
        del b
        return unwrap_fn(v).data

    _fn.__name__ = fn_name
    return _fn


def _make_unwrap_matrix(elem_type: EastType, unwrap_fn: Any, fn_name: str) -> Any:
    @lib_function([NnValueType], MatrixType(elem_type))
    def _fn(b: Any, v: Any) -> Any:
        t = b.const(unwrap_fn(v))
        b.if_(
            t.shape.size() != 2,
            lambda tb: tb.error(East.value(f"{fn_name}: expected rank-2 tensor, got rank ", StringType) + East.print(t.shape.size())),
        )
        rows = b.const(t.shape.get(0))
        cols = b.const(t.shape.get(1))
        return East.if_else(
            (rows == 0) | (cols == 0),
            East.Matrix.zeros(elem_type, rows, cols),
            t.data.to_matrix(rows, cols),
        )

    _fn.__name__ = fn_name
    return _fn


unwrap_float = _make_unwrap("float", TensorType, "unwrap_float")
"""Extract the ``TensorType`` struct from a ``float`` ``NnValueType`` (errors on other cases)."""

unwrap_float64 = _make_unwrap("float64", TensorType, "unwrap_float64")
"""Extract the ``TensorType`` struct from a ``float64`` ``NnValueType`` (errors on other cases)."""

unwrap_int = _make_unwrap("integer", IntegerTensorType, "unwrap_int")
"""Extract the ``IntegerTensorType`` struct from an ``integer`` ``NnValueType`` (errors on other cases)."""

unwrap_bool = _make_unwrap("boolean", BooleanTensorType, "unwrap_bool")
"""Extract the ``BooleanTensorType`` struct from a ``boolean`` ``NnValueType`` (errors on other cases)."""

unwrap_float_vector = _make_unwrap_vector(FloatType, unwrap_float, "unwrap_float_vector")
"""Extract the flat ``Vector<Float>`` data from a ``float`` ``NnValueType``."""

unwrap_float64_vector = _make_unwrap_vector(FloatType, unwrap_float64, "unwrap_float64_vector")
"""Extract the flat ``Vector<Float>`` data from a ``float64`` ``NnValueType``."""

unwrap_int_vector = _make_unwrap_vector(IntegerType, unwrap_int, "unwrap_int_vector")
"""Extract the flat ``Vector<Integer>`` data from an ``integer`` ``NnValueType``."""

unwrap_bool_vector = _make_unwrap_vector(BooleanType, unwrap_bool, "unwrap_bool_vector")
"""Extract the flat ``Vector<Boolean>`` data from a ``boolean`` ``NnValueType``."""

unwrap_float_matrix = _make_unwrap_matrix(FloatType, unwrap_float, "unwrap_float_matrix")
"""Extract a rank-2 ``float`` ``NnValueType`` as a ``Matrix<Float>`` (safely handles 0-row / 0-col tensors)."""

unwrap_float64_matrix = _make_unwrap_matrix(FloatType, unwrap_float64, "unwrap_float64_matrix")
"""Extract a rank-2 ``float64`` ``NnValueType`` as a ``Matrix<Float>`` (safely handles 0-row / 0-col tensors)."""

unwrap_int_matrix = _make_unwrap_matrix(IntegerType, unwrap_int, "unwrap_int_matrix")
"""Extract a rank-2 ``integer`` ``NnValueType`` as a ``Matrix<Integer>`` (safely handles 0-row / 0-col tensors)."""

unwrap_bool_matrix = _make_unwrap_matrix(BooleanType, unwrap_bool, "unwrap_bool_matrix")
"""Extract a rank-2 ``boolean`` ``NnValueType`` as a ``Matrix<Boolean>`` (safely handles 0-row / 0-col tensors)."""


# ---------------------------------------------------------------------------
# TensorRef & MultiOutputRef — fluent East-backed operand handles
# ---------------------------------------------------------------------------


class TensorRef:
    """Handle to an input, parameter, or node inside an East :class:`NetBuilder`.

    ``name`` is a ``StringExpression`` (already bound via ``b.const`` / ``b.let``
    or a string literal), so reusing a ``TensorRef`` never re-emits or
    re-evaluates its node. Supports natural arithmetic operators (``+``, ``-``,
    ``*``, ``/``, ``//``, ``%``, ``**``, unary ``-``, ``abs``) and fluent method
    chaining across ops and auto-parameterised layers.
    """

    __slots__ = ("builder", "name", "dtype")

    def __init__(self, builder: NetBuilder, name: StringExpression, dtype: str | None = None) -> None:
        self.builder = builder
        self.name = name
        self.dtype = dtype

    def __repr__(self) -> str:
        return f"TensorRef({self.name!r})"

    def at(self, b: Block) -> TensorRef:
        """Return a handle to the same tensor that emits subsequent ops into block ``b``."""
        return TensorRef(self.builder.at(b), self.name, dtype=self.dtype)

    def _coerce(self, other: Any, *, force_dtype: str | None = None) -> TensorRef:
        if isinstance(other, TensorRef):
            return other
        if force_dtype is not None:
            return self.builder.constant(other, dtype=force_dtype)
        if isinstance(other, Expression):
            et = other.east_type.type
            if et == "Boolean":
                return self.builder.constant(other, dtype="boolean")
            if et == "Integer":
                if self.dtype == "integer":
                    return self.builder.constant(other, dtype="integer")
                target = "float64" if self.dtype == "float64" else "float"
                return self.builder.constant(other.to_float(), dtype=target)  # type: ignore[attr-defined]
            if et == "Float":
                target = "float64" if self.dtype == "float64" else "float"
                return self.builder.constant(other, dtype=target)
            raise ExpressionError(f"TensorRef operator cannot coerce East expression of type {et}")
        if isinstance(other, bool):
            return self.builder.constant(other, dtype="boolean")
        if isinstance(other, int):
            target = self.dtype if self.dtype in ("integer", "float64", "float") else "float"
            return self.builder.constant(other, dtype=target)
        target = "float64" if self.dtype == "float64" else "float"
        return self.builder.constant(other, dtype=target)

    # Python arithmetic operators
    def __add__(self, other: Any) -> TensorRef:
        return self.builder.add(self, self._coerce(other))

    def __radd__(self, other: Any) -> TensorRef:
        return self.builder.add(self._coerce(other), self)

    def __sub__(self, other: Any) -> TensorRef:
        return self.builder.sub(self, self._coerce(other))

    def __rsub__(self, other: Any) -> TensorRef:
        return self.builder.sub(self._coerce(other), self)

    def __mul__(self, other: Any) -> TensorRef:
        return self.builder.mul(self, self._coerce(other))

    def __rmul__(self, other: Any) -> TensorRef:
        return self.builder.mul(self._coerce(other), self)

    def __truediv__(self, other: Any) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.div(self, self._coerce(other, force_dtype=dt))

    def __rtruediv__(self, other: Any) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.div(self._coerce(other, force_dtype=dt), self)

    def __floordiv__(self, other: Any) -> TensorRef:
        return self.builder.floor_div(self, self._coerce(other, force_dtype="integer"))

    def __mod__(self, other: Any) -> TensorRef:
        return self.builder.remainder(self, self._coerce(other))

    def __pow__(self, other: Any) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.pow(self, self._coerce(other, force_dtype=dt))

    def __neg__(self) -> TensorRef:
        return self.builder.neg(self)

    def __abs__(self) -> TensorRef:
        return self.builder.abs(self)

    # Fluent binary & comparison helpers
    def add(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.add(self, self._coerce(other), name=name)

    def sub(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.sub(self, self._coerce(other), name=name)

    def mul(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.mul(self, self._coerce(other), name=name)

    def div(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.div(self, self._coerce(other, force_dtype=dt), name=name)

    def floor_div(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.floor_div(self, self._coerce(other, force_dtype="integer"), name=name)

    def pow(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        dt = "float64" if self.dtype == "float64" else "float"
        return self.builder.pow(self, self._coerce(other, force_dtype=dt), name=name)

    def remainder(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.remainder(self, self._coerce(other), name=name)

    def maximum(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.maximum(self, self._coerce(other), name=name)

    def minimum(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.minimum(self, self._coerce(other), name=name)

    def eq(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.eq(self, self._coerce(other), name=name)

    def ne(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.ne(self, self._coerce(other), name=name)

    def lt(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.lt(self, self._coerce(other), name=name)

    def le(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.le(self, self._coerce(other), name=name)

    def gt(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.gt(self, self._coerce(other), name=name)

    def ge(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.ge(self, self._coerce(other), name=name)

    def logical_not(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.logical_not(self, name=name)

    def logical_and(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.logical_and(self, self._coerce(other, force_dtype="boolean"), name=name)

    def logical_or(self, other: Any, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.logical_or(self, self._coerce(other, force_dtype="boolean"), name=name)

    # Fluent unary element-wise helpers
    def neg(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.neg(self, name=name)

    def abs(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.abs(self, name=name)

    def floor(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.floor(self, name=name)

    def ceil(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.ceil(self, name=name)

    def round(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.round(self, name=name)

    def exp(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.exp(self, name=name)

    def expm1(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.expm1(self, name=name)

    def log(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.log(self, name=name)

    def log1p(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.log1p(self, name=name)

    def sqrt(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.sqrt(self, name=name)

    def erf(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.erf(self, name=name)

    def lgamma(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.lgamma(self, name=name)

    def softplus(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.softplus(self, name=name)

    def sigmoid(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.sigmoid(self, name=name)

    def tanh(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.tanh(self, name=name)

    def relu(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.relu(self, name=name)

    def gelu(self, approximate: Any = "exact", name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.gelu(self, approximate=approximate, name=name)

    def silu(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.silu(self, name=name)

    def clamp(self, min_val: Any = None, max_val: Any = None, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.clamp(self, min_val=min_val, max_val=max_val, name=name)

    def sin(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.sin(self, name=name)

    def cos(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.cos(self, name=name)

    def nan_to_num(
        self,
        *,
        nan: float | int | FloatExpression = 0.0,
        posinf: float | int | FloatExpression = 0.0,
        neginf: float | int | FloatExpression = 0.0,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.nan_to_num(self, nan=nan, posinf=posinf, neginf=neginf, name=name)

    def is_nan(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.is_nan(self, name=name)

    def is_finite(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.is_finite(self, name=name)

    def normal_cdf(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.normal_cdf(self, name=name)

    def log_normal_cdf(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.log_normal_cdf(self, name=name)

    def normal_quantile(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.normal_quantile(self, name=name)

    def log1mexp(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.log1mexp(self, name=name)

    # Fluent indexing, layout, and axis ops
    def take_along(self, index: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.take_along(self, index, axis, name=name)

    def mask_select(self, mask: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.mask_select(self, mask, name=name)

    def repeat(self, counts: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.repeat(self, counts, name=name)

    def split(
        self,
        axis: int | IntegerExpression,
        sizes: Sequence[int | IntegerExpression] | ArrayExpression,
        part: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.split(self, axis, sizes, part, name=name)

    def slice(
        self,
        axis: int | IntegerExpression,
        start: int | IntegerExpression,
        stop: Any = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.slice(self, axis, start, stop=stop, name=name)

    def pad(
        self,
        axis: int | IntegerExpression,
        before: int | IntegerExpression,
        after: int | IntegerExpression,
        mode: Any = "zeros",
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.pad(self, axis, before, after, mode=mode, name=name)

    def reshape(self, *shape: Any, name: StringExpression | str | None = None) -> TensorRef:
        if len(shape) == 1 and (
            isinstance(shape[0], (list, tuple))
            or (isinstance(shape[0], Expression) and is_type_equal(shape[0].east_type, ArrayType(IntegerType)))
        ):
            return self.builder.reshape(self, cast(Any, shape[0]), name=name)
        return self.builder.reshape(self, list(shape), name=name)

    def permute(self, axes: Sequence[int | IntegerExpression] | ArrayExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.permute(self, axes, name=name)

    def broadcast(self, like: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.broadcast(self, like, name=name)

    def cast(self, dtype: str | VariantExpression | EastVariant, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.cast(self, dtype, name=name)

    def shape_of(self, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.shape_of(self, axis, name=name)

    def segment_reduce(
        self,
        segments: TensorRef | StringExpression | str,
        size: TensorRef | StringExpression | str,
        reduce: Any,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.segment_reduce(self, segments, size, reduce, name=name)

    def segment_softmax(self, segments: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.segment_softmax(self, segments, name=name)

    def segment_log_softmax(self, segments: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.segment_log_softmax(self, segments, name=name)

    def scatter_add(
        self,
        index: TensorRef | StringExpression | str,
        size: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.scatter_add(self, index, size, name=name)

    def sum(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.sum(self, axis, name=name)

    def mean(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.mean(self, axis, name=name)

    def max(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.max(self, axis, name=name)

    def min(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.min(self, axis, name=name)

    def logsumexp(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.logsumexp(self, axis, name=name)

    def softmax(self, axis: int | IntegerExpression = -1, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.softmax(self, axis, name=name)

    def log_softmax(self, axis: int | IntegerExpression = -1, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.log_softmax(self, axis, name=name)

    def cumsum(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.cumsum(self, axis, name=name)

    def cummax(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.cummax(self, axis, name=name)

    def cummin(self, axis: int | IntegerExpression = 0, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.cummin(self, axis, name=name)

    def argmax(self, axis: int | IntegerExpression = -1, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.argmax(self, axis, name=name)

    def argmin(self, axis: int | IntegerExpression = -1, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.argmin(self, axis, name=name)

    def argsort(
        self,
        axis: int | IntegerExpression = -1,
        descending: bool | BooleanExpression = False,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.argsort(self, axis, descending=descending, name=name)

    # Fluent dense, pooling, norm, embedding, attention, and training helpers
    def linear(self, in_dim: int | IntegerExpression, out_dim: int | IntegerExpression, **kwargs: Any) -> TensorRef:
        return self.builder.linear(self, in_dim, out_dim, **kwargs)

    def linear_op(
        self,
        weight: TensorRef | StringExpression | str,
        bias: Any = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.linear_op(self, weight, bias=bias, name=name)

    def conv1d(
        self,
        in_channels: int | IntegerExpression,
        out_channels: int | IntegerExpression,
        kernel: int | IntegerExpression,
        **kwargs: Any,
    ) -> TensorRef:
        return self.builder.conv1d(self, in_channels, out_channels, kernel, **kwargs)

    def conv1d_op(self, weight: TensorRef | StringExpression | str, **kwargs: Any) -> TensorRef:
        return self.builder.conv1d_op(self, weight, **kwargs)

    def conv2d(
        self,
        in_channels: int | IntegerExpression,
        out_channels: int | IntegerExpression,
        kernel: Any,
        **kwargs: Any,
    ) -> TensorRef:
        return self.builder.conv2d(self, in_channels, out_channels, kernel, **kwargs)

    def conv2d_op(self, weight: TensorRef | StringExpression | str, **kwargs: Any) -> TensorRef:
        return self.builder.conv2d_op(self, weight, **kwargs)

    def avg_pool1d(self, kernel: int | IntegerExpression, stride: int | IntegerExpression | None = None, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.avg_pool1d(self, kernel, stride=stride, name=name)

    def max_pool1d(self, kernel: int | IntegerExpression, stride: int | IntegerExpression | None = None, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.max_pool1d(self, kernel, stride=stride, name=name)

    def max_pool2d(self, kernel: Any, stride: Any = None, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.max_pool2d(self, kernel, stride=stride, name=name)

    def upsample_nearest(self, scale: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.upsample_nearest(self, scale, name=name)

    def upsample_linear(self, scale: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.upsample_linear(self, scale, name=name)

    def layer_norm(self, dim: int | IntegerExpression, **kwargs: Any) -> TensorRef:
        return self.builder.layer_norm(self, dim, **kwargs)

    def layer_norm_op(self, **kwargs: Any) -> TensorRef:
        return self.builder.layer_norm_op(self, **kwargs)

    def rms_norm(self, dim: int | IntegerExpression, **kwargs: Any) -> TensorRef:
        return self.builder.rms_norm(self, dim, **kwargs)

    def rms_norm_op(self, **kwargs: Any) -> TensorRef:
        return self.builder.rms_norm_op(self, **kwargs)

    def group_norm(
        self,
        groups: int | IntegerExpression,
        channels: int | IntegerExpression,
        **kwargs: Any,
    ) -> TensorRef:
        return self.builder.group_norm(self, groups, channels, **kwargs)

    def group_norm_op(self, groups: int | IntegerExpression, **kwargs: Any) -> TensorRef:
        return self.builder.group_norm_op(self, groups, **kwargs)

    def embedding(
        self,
        num_embeddings: int | IntegerExpression,
        embedding_dim: int | IntegerExpression,
        **kwargs: Any,
    ) -> TensorRef:
        return self.builder.embedding(self, num_embeddings, embedding_dim, **kwargs)

    def rotary(
        self,
        positions: TensorRef | StringExpression | str,
        heads: int | IntegerExpression,
        *,
        base: float | int | FloatExpression = 10000.0,
        convention: Any = "halves",
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self.builder.rotary(self, positions, heads, base=base, convention=convention, name=name)

    def dropout(self, p: float | int | FloatExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.dropout(self, p, name=name)

    def stop_gradient(self, name: StringExpression | str | None = None) -> TensorRef:
        return self.builder.stop_gradient(self, name=name)


class MultiOutputRef:
    """Handle returned by :meth:`NetBuilder.call` and :meth:`NetBuilder.loop`."""

    __slots__ = ("builder", "name")

    def __init__(self, builder: NetBuilder, name: StringExpression) -> None:
        self.builder = builder
        self.name = name

    def at(self, b: Block) -> MultiOutputRef:
        """Return a view of this handle whose selected outputs emit into block ``b``."""
        return MultiOutputRef(self.builder.at(b), self.name)

    def out(self, output_name: StringExpression | str, *, dtype: str | None = None) -> TensorRef:
        """Select one named output ``<node>.<output_name>``."""
        full = self.name + East.value(".", StringType) + _as_str(output_name)
        return TensorRef(self.builder, full, dtype=dtype)

    def __getitem__(self, output_name: StringExpression | str) -> TensorRef:
        return self.out(output_name)

    def single(self, *, dtype: str | None = None) -> TensorRef:
        """Refer to the bare node name when the module or loop has exactly one output."""
        return TensorRef(self.builder, self.name, dtype=dtype)


# ---------------------------------------------------------------------------
# NetBuilder — strictly East-IR graph builder
# ---------------------------------------------------------------------------


class _BuilderState:
    __slots__ = ("inputs", "params", "modules", "nodes", "sep")

    def __init__(self, b: Block, sep: str) -> None:
        self.inputs: DictExpression = b.const(East.new_dict(StringType, NnInputSpecType))
        self.params: DictExpression = b.const(East.new_dict(StringType, NnParamSpecType))
        self.modules: DictExpression = b.const(East.new_dict(StringType, NetType))
        self.nodes: ArrayExpression = b.const(East.new_array(NnNodeType))
        self.sep = sep


class NetBuilder:
    """Strictly East-only fluent graph builder emitting ``NetType`` IR inside ``@East.function``.

    All state (``inputs``, ``params``, ``modules``, ``nodes``) lives in East IR
    collections allocated in the initial block ``b``, and node names are derived
    dynamically from ``nodes.size()``, making the builder safe inside ``b.if_``,
    ``b.while_``, and ``b.for_`` via ``with g.block(lb):`` or ``g.at(lb)``.

    Auto-parameterised layers default to PyTorch-compatible dot-separated parameter
    names (``sep="."``, e.g. ``"fc.weight"``, ``"layers.0.conv.bias"``).
    """

    __slots__ = ("_state", "_blocks")

    def __init__(
        self,
        b: Block,
        *,
        sep: str = ".",
        _state: _BuilderState | None = None,
    ) -> None:
        if not isinstance(b, Block):
            raise TypeError(
                "NetBuilder(b) is strictly East-only and requires the Block `b` "
                f"from an @East.function body, got {type(b).__name__}"
            )
        if not isinstance(sep, str):
            raise TypeError(f"NetBuilder sep must be a str, got {type(sep).__name__}")
        self._state = _state if _state is not None else _BuilderState(b, sep)
        self._blocks: list[Block] = [b]

    @property
    def _b(self) -> Block:
        return self._blocks[-1]

    @property
    def sep(self) -> str:
        """Separator between layer prefix and parameter suffix (default ``"."``)."""
        return self._state.sep

    def at(self, b: Block) -> NetBuilder:
        """Return a lightweight view sharing this builder's state but emitting into block ``b``."""
        return NetBuilder(b, sep=self._state.sep, _state=self._state)

    @contextmanager
    def block(self, b: Block) -> Iterator[NetBuilder]:
        """Temporarily redirect all emissions on ``self`` (and its ``TensorRef``s) to inner block ``b``."""
        if not isinstance(b, Block):
            raise TypeError(f"g.block(b) requires an East Block, got {type(b).__name__}")
        self._blocks.append(b)
        try:
            yield self
        finally:
            self._blocks.pop()

    def let(self, initial: TensorRef | StringExpression | str, *, dtype: str | None = None) -> TensorRef:
        """Bind a mutable East ``String`` variable holding a tensor operand name (reassign with ``lb.assign(h.name, nxt.name)``)."""
        var = self._b.let(_ref_name(initial), StringType)
        inferred = dtype if dtype is not None else (initial.dtype if isinstance(initial, TensorRef) else None)
        return TensorRef(self, var, dtype=inferred)

    def ref(self, name: TensorRef | StringExpression | str, *, dtype: str | None = None) -> TensorRef:
        """Wrap an existing operand name (static or dynamic ``StringExpression``) as a :class:`TensorRef`."""
        inferred = dtype if dtype is not None else (name.dtype if isinstance(name, TensorRef) else None)
        return TensorRef(self, _ref_name(name), dtype=inferred)

    # ---- Internal IR emission -----------------------------------------------

    def _auto_name(self, hint: str) -> StringExpression:
        return East.value(f"{hint}_", StringType) + East.print(self._state.nodes.size())

    def _fresh_node_name(self, hint: str, name: StringExpression | str | None) -> StringExpression:
        if name is None:
            return self._b.const(self._auto_name(hint), StringType)
        if isinstance(name, str):
            if "." in name:
                return self._b.const(self._auto_name(hint), StringType)
            return East.value(name, StringType)
        n_expr = self._b.const(_as_str(name), StringType)
        return self._b.const(
            East.if_else(n_expr.contains("."), self._auto_name(hint), n_expr),
            StringType,
        )

    def _layer_prefix(self, hint: str, name: StringExpression | str | None) -> StringExpression:
        if name is None:
            return self._b.const(self._auto_name(hint), StringType)
        if isinstance(name, str):
            return East.value(name, StringType)
        return self._b.const(_as_str(name), StringType)

    def _emit(
        self,
        hint: str,
        tag: str,
        payload: dict[str, Any],
        name: StringExpression | str | None = None,
        *,
        dtype: str | None = None,
    ) -> TensorRef:
        node_name = self._fresh_node_name(hint, name)
        op_expr = _variant_expr(tag, payload, NnOpType)
        self._b.do(self._state.nodes.push_last(East.value({"name": node_name, "op": op_expr}, NnNodeType)))
        return TensorRef(self, node_name, dtype=dtype)

    def _opt_param(
        self,
        flag: bool | BooleanExpression,
        param_name: StringExpression,
        shape: Sequence[int | IntegerExpression] | ArrayExpression,
        *,
        init: Any,
        trainable: bool | BooleanExpression,
        decay: float | int | FloatExpression,
        lr_scale: float | int | FloatExpression,
    ) -> TensorRef | VariantExpression | None:
        if isinstance(flag, bool):
            if not flag:
                return None
            return self.param(param_name, shape, init=init, trainable=trainable, decay=decay, lr_scale=lr_scale)
        flag_expr = _as_bool(flag)
        opt_var: VariantExpression = self._b.let(East.value(none, OptionType(StringType)), OptionType(StringType))

        def _declare(tb: Block) -> None:
            p = self.at(tb).param(param_name, shape, init=init, trainable=trainable, decay=decay, lr_scale=lr_scale)
            tb.assign(opt_var, _some_expr(p.name, OptionType(StringType)))

        self._b.if_(flag_expr, _declare)
        return opt_var

    # ---- Graph structure declarations ---------------------------------------

    def input(
        self,
        name: StringExpression | str,
        rank: int | IntegerExpression,
        dtype: str | VariantExpression | EastVariant = "float",
    ) -> TensorRef:
        """Declare a network input (``dtype`` defaults to ``"float"``)."""
        name_expr = self._b.const(_as_str(name), StringType) if isinstance(name, Expression) else _as_str(name)
        spec = East.value({"dtype": _as_enum(dtype, NnDTypeType), "rank": _as_int(rank)}, NnInputSpecType)
        self._b.do(self._state.inputs.insert(name_expr, spec))
        dt = dtype if isinstance(dtype, str) else None
        return TensorRef(self, name_expr, dtype=dt)

    def param(
        self,
        name: StringExpression | str,
        shape: Sequence[int | IntegerExpression] | ArrayExpression,
        *,
        init: str | tuple[str, float | FloatExpression] | VariantExpression | EastVariant | None = None,
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression | None = None,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """Declare a parameter tensor (dot-separated names like ``"fc.weight"`` are supported)."""
        name_expr = self._b.const(_as_str(name), StringType) if isinstance(name, Expression) else _as_str(name)
        spec = param_spec(shape, init=init, trainable=trainable, decay=decay, lr_scale=lr_scale)
        self._b.do(self._state.params.insert(name_expr, spec))
        return TensorRef(self, name_expr, dtype="float")

    def module(
        self,
        name: StringExpression | str,
        net_or_fn: Expression | Callable[[Block, NetBuilder], Any],
    ) -> NetBuilder:
        """Register a reusable sub-module by name (fluent: returns ``self``).

        ``net_or_fn`` may be a ``NetType`` expression (e.g. from ``sub.build(...)``
        or another ``@East.function``) or a block-first callback ``(b, sub) -> outputs``.
        """
        if callable(net_or_fn) and not isinstance(net_or_fn, Expression):
            sub = NetBuilder(self._b, sep=self._state.sep)
            outs = net_or_fn(self._b, sub)
            sub_net: Expression = (
                outs if isinstance(outs, Expression) and is_type_equal(outs.east_type, NetType) else sub.build(outs)
            )
        else:
            if not isinstance(net_or_fn, Expression) or not is_type_equal(net_or_fn.east_type, NetType):
                raise ExpressionError("module() expects a NetType expression or a (b, sub) callback")
            sub_net = net_or_fn
        self._b.do(self._state.modules.insert(_as_str(name), sub_net))
        return self

    def build(
        self,
        outputs: Mapping[str, TensorRef | StringExpression | str] | DictExpression,
    ) -> RecursiveExpression:
        """Finalise and return a ``NetType`` East expression."""
        return East.wrap_recursive(
            {
                "inputs": self._state.inputs,
                "params": self._state.params,
                "modules": self._state.modules,
                "nodes": self._state.nodes,
                "outputs": _as_ref_dict(outputs),
            },
            NetType,
        )

    # ---- Indexing and layout ------------------------------------------------

    def gather(
        self,
        table: TensorRef | StringExpression | str,
        index: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("gather", "gather", {"table": _ref_name(table), "index": _ref_name(index)}, name)

    def take_along(
        self,
        x: TensorRef | StringExpression | str,
        index: TensorRef | StringExpression | str,
        axis: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("take_along", "take_along", {"x": _ref_name(x), "index": _ref_name(index), "axis": _as_int(axis)}, name)

    def mask_select(
        self,
        x: TensorRef | StringExpression | str,
        mask: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("mask_select", "mask_select", {"x": _ref_name(x), "mask": _ref_name(mask)}, name)

    def mask_indices(
        self,
        mask: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("mask_indices", "mask_indices", {"mask": _ref_name(mask)}, name, dtype="integer")

    def repeat(
        self,
        x: TensorRef | StringExpression | str,
        counts: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("repeat", "repeat", {"x": _ref_name(x), "counts": _ref_name(counts)}, name)

    def range(
        self,
        start: int | IntegerExpression,
        stop: TensorRef | StringExpression | str,
        step: int | IntegerExpression = 1,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "range",
            "range",
            {"start": _as_int(start), "stop": _ref_name(stop), "step": _as_int(step)},
            name,
            dtype="integer",
        )

    def searchsorted(
        self,
        sorted_t: TensorRef | StringExpression | str,
        values: TensorRef | StringExpression | str,
        right: bool | BooleanExpression = False,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "searchsorted",
            "searchsorted",
            {"sorted": _ref_name(sorted_t), "values": _ref_name(values), "right": _as_bool(right)},
            name,
            dtype="integer",
        )

    def embedding_bag(
        self,
        table: TensorRef | StringExpression | str,
        index: TensorRef | StringExpression | str,
        segments: TensorRef | StringExpression | str,
        size: TensorRef | StringExpression | str,
        *,
        weights: Any = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "embedding_bag",
            "embedding_bag",
            {
                "table": _ref_name(table),
                "index": _ref_name(index),
                "weights": _as_option(weights, StringType, _ref_name),
                "segments": _ref_name(segments),
                "size": _ref_name(size),
            },
            name,
        )

    def segment_reduce(
        self,
        x: TensorRef | StringExpression | str,
        segments: TensorRef | StringExpression | str,
        size: TensorRef | StringExpression | str,
        reduce: str | VariantExpression | EastVariant,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "segment_reduce",
            "segment_reduce",
            {
                "x": _ref_name(x),
                "segments": _ref_name(segments),
                "size": _ref_name(size),
                "reduce": _as_enum(reduce, NnReduceType),
            },
            name,
        )

    def segment_softmax(
        self,
        x: TensorRef | StringExpression | str,
        segments: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("segment_softmax", "segment_softmax", {"x": _ref_name(x), "segments": _ref_name(segments)}, name)

    def segment_log_softmax(
        self,
        x: TensorRef | StringExpression | str,
        segments: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("segment_log_softmax", "segment_log_softmax", {"x": _ref_name(x), "segments": _ref_name(segments)}, name)

    def scatter_add(
        self,
        x: TensorRef | StringExpression | str,
        index: TensorRef | StringExpression | str,
        size: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("scatter_add", "scatter_add", {"x": _ref_name(x), "index": _ref_name(index), "size": _ref_name(size)}, name)

    def scatter_update(
        self,
        target: TensorRef | StringExpression | str,
        index: TensorRef | StringExpression | str,
        values: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "scatter_update",
            "scatter_update",
            {"target": _ref_name(target), "index": _ref_name(index), "values": _ref_name(values)},
            name,
        )

    def concat(
        self,
        inputs: Sequence[TensorRef | StringExpression | str] | ArrayExpression,
        axis: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("concat", "concat", {"inputs": _as_str_array(inputs), "axis": _as_int(axis)}, name)

    def split(
        self,
        x: TensorRef | StringExpression | str,
        axis: int | IntegerExpression,
        sizes: Sequence[int | IntegerExpression] | ArrayExpression,
        part: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "split",
            "split",
            {"x": _ref_name(x), "axis": _as_int(axis), "sizes": _as_int_array(sizes), "part": _as_int(part)},
            name,
        )

    def slice(
        self,
        x: TensorRef | StringExpression | str,
        axis: int | IntegerExpression,
        start: int | IntegerExpression,
        stop: int | IntegerExpression | VariantExpression | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "slice",
            "slice",
            {
                "x": _ref_name(x),
                "axis": _as_int(axis),
                "start": _as_int(start),
                "stop": _as_option(stop, IntegerType, _as_int),
            },
            name,
        )

    def pad(
        self,
        x: TensorRef | StringExpression | str,
        axis: int | IntegerExpression,
        before: int | IntegerExpression,
        after: int | IntegerExpression,
        mode: str | VariantExpression | EastVariant = "zeros",
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "pad",
            "pad",
            {
                "x": _ref_name(x),
                "axis": _as_int(axis),
                "before": _as_int(before),
                "after": _as_int(after),
                "mode": _as_enum(mode, NnPadModeType),
            },
            name,
        )

    def reshape(
        self,
        x: TensorRef | StringExpression | str,
        shape: Sequence[int | IntegerExpression] | ArrayExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("reshape", "reshape", {"x": _ref_name(x), "shape": _as_int_array(shape)}, name)

    def permute(
        self,
        x: TensorRef | StringExpression | str,
        axes: Sequence[int | IntegerExpression] | ArrayExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("permute", "permute", {"x": _ref_name(x), "axes": _as_int_array(axes)}, name)

    def broadcast(
        self,
        x: TensorRef | StringExpression | str,
        like: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("broadcast", "broadcast", {"x": _ref_name(x), "like": _ref_name(like)}, name)

    def where(
        self,
        cond: TensorRef | StringExpression | str,
        a: TensorRef | StringExpression | str,
        b: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("where", "where", {"cond": _ref_name(cond), "a": _ref_name(a), "b": _ref_name(b)}, name)

    def constant(
        self,
        value: Any,
        dtype: str | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        val, dt = _as_constant_value(value, dtype)
        return self._emit("const", "constant", {"value": val}, name, dtype=dt)

    def cast(
        self,
        x: TensorRef | StringExpression | str,
        dtype: str | VariantExpression | EastVariant,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        dt = dtype if isinstance(dtype, str) else None
        return self._emit("cast", "cast", {"x": _ref_name(x), "dtype": _as_enum(dtype, NnDTypeType)}, name, dtype=dt)

    def shape_of(
        self,
        x: TensorRef | StringExpression | str,
        axis: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("shape", "shape_of", {"x": _ref_name(x), "axis": _as_int(axis)}, name, dtype="integer")

    # ---- Dense (low-level ops + PyTorch-compatible auto-param layers) -------

    def linear_op(
        self,
        x: TensorRef | StringExpression | str,
        weight: TensorRef | StringExpression | str,
        bias: Any = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "linear",
            "linear",
            {"x": _ref_name(x), "weight": _ref_name(weight), "bias": _as_option(bias, StringType, _ref_name)},
            name,
        )

    def linear(
        self,
        x: TensorRef | StringExpression | str,
        in_dim: int | IntegerExpression,
        out_dim: int | IntegerExpression,
        *,
        name: StringExpression | str | None = None,
        bias: bool | BooleanExpression = True,
        init: Any = "xavier_uniform",
        bias_init: Any = "zeros",
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 1.0,
        bias_decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """Linear layer ``x·Wᵀ + b`` auto-declaring ``{name}{sep}weight`` and optional ``{name}{sep}bias``."""
        prefix = self._layer_prefix("fc", name)
        sep = self._state.sep
        w = self.param(
            prefix + East.value(f"{sep}weight", StringType),
            [out_dim, in_dim],
            init=init,
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        b_ref = self._opt_param(
            bias,
            prefix + East.value(f"{sep}bias", StringType),
            [out_dim],
            init=bias_init,
            trainable=trainable,
            decay=bias_decay,
            lr_scale=lr_scale,
        )
        return self.linear_op(x, w, b_ref, name=prefix if name is not None else None)

    def einsum(
        self,
        subscripts: StringExpression | str,
        inputs: Sequence[TensorRef | StringExpression | str] | ArrayExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "einsum",
            "einsum",
            {"subscripts": _as_str(subscripts), "inputs": _as_str_array(inputs)},
            name,
        )

    def conv1d_op(
        self,
        x: TensorRef | StringExpression | str,
        weight: TensorRef | StringExpression | str,
        *,
        bias: Any = None,
        stride: int | IntegerExpression = 1,
        dilation: int | IntegerExpression = 1,
        groups: int | IntegerExpression = 1,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "conv1d",
            "conv1d",
            {
                "x": _ref_name(x),
                "weight": _ref_name(weight),
                "bias": _as_option(bias, StringType, _ref_name),
                "stride": _as_int(stride),
                "dilation": _as_int(dilation),
                "groups": _as_int(groups),
            },
            name,
        )

    def conv1d(
        self,
        x: TensorRef | StringExpression | str,
        in_channels: int | IntegerExpression,
        out_channels: int | IntegerExpression,
        kernel: int | IntegerExpression,
        *,
        name: StringExpression | str | None = None,
        bias: bool | BooleanExpression = True,
        stride: int | IntegerExpression = 1,
        dilation: int | IntegerExpression = 1,
        groups: int | IntegerExpression = 1,
        init: Any = "kaiming_uniform",
        bias_init: Any = "zeros",
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 1.0,
        bias_decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """1D convolution auto-declaring ``{name}{sep}weight`` ``[out, in/groups, kernel]`` and optional ``{name}{sep}bias``."""
        prefix = self._layer_prefix("conv1d", name)
        sep = self._state.sep
        in_per_group = (
            _as_int(in_channels)
            if (isinstance(groups, int) and not isinstance(groups, bool) and groups == 1)
            else _as_int(in_channels).divide(_as_int(groups))
        )
        w = self.param(
            prefix + East.value(f"{sep}weight", StringType),
            [out_channels, in_per_group, kernel],
            init=init,
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        b_ref = self._opt_param(
            bias,
            prefix + East.value(f"{sep}bias", StringType),
            [out_channels],
            init=bias_init,
            trainable=trainable,
            decay=bias_decay,
            lr_scale=lr_scale,
        )
        return self.conv1d_op(
            x,
            w,
            bias=b_ref,
            stride=stride,
            dilation=dilation,
            groups=groups,
            name=prefix if name is not None else None,
        )

    def conv2d_op(
        self,
        x: TensorRef | StringExpression | str,
        weight: TensorRef | StringExpression | str,
        *,
        bias: Any = None,
        stride: Any = (1, 1),
        dilation: Any = (1, 1),
        groups: int | IntegerExpression = 1,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "conv2d",
            "conv2d",
            {
                "x": _ref_name(x),
                "weight": _ref_name(weight),
                "bias": _as_option(bias, StringType, _ref_name),
                "stride": _as_int_pair(stride, self._b),
                "dilation": _as_int_pair(dilation, self._b),
                "groups": _as_int(groups),
            },
            name,
        )

    def conv2d(
        self,
        x: TensorRef | StringExpression | str,
        in_channels: int | IntegerExpression,
        out_channels: int | IntegerExpression,
        kernel: Any,
        *,
        name: StringExpression | str | None = None,
        bias: bool | BooleanExpression = True,
        stride: Any = (1, 1),
        dilation: Any = (1, 1),
        groups: int | IntegerExpression = 1,
        init: Any = "kaiming_uniform",
        bias_init: Any = "zeros",
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 1.0,
        bias_decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """2D convolution auto-declaring ``{name}{sep}weight`` ``[out, in/groups, kh, kw]`` and optional ``{name}{sep}bias``."""
        prefix = self._layer_prefix("conv2d", name)
        sep = self._state.sep
        in_per_group = (
            _as_int(in_channels)
            if (isinstance(groups, int) and not isinstance(groups, bool) and groups == 1)
            else _as_int(in_channels).divide(_as_int(groups))
        )
        if isinstance(kernel, Expression) and is_type_equal(kernel.east_type, ArrayType(IntegerType)):
            k_arr = self._b.const(kernel, ArrayType(IntegerType))
            kh, kw = k_arr.get(0), k_arr.get(1)
        elif isinstance(kernel, Expression) and kernel.east_type.type == "Integer":
            k_val = self._b.const(kernel, IntegerType)
            kh, kw = k_val, k_val
        elif isinstance(kernel, int) and not isinstance(kernel, bool):
            kh, kw = East.value(kernel, IntegerType), East.value(kernel, IntegerType)
        elif isinstance(kernel, Sequence) and not isinstance(kernel, (str, bytes)) and len(kernel) == 2:
            kh, kw = _as_int(kernel[0]), _as_int(kernel[1])
        else:
            raise TypeError(f"conv2d kernel must be int, IntegerExpression, 2-tuple, or Array<Integer>, got {type(kernel).__name__}")
        w = self.param(
            prefix + East.value(f"{sep}weight", StringType),
            [out_channels, in_per_group, kh, kw],
            init=init,
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        b_ref = self._opt_param(
            bias,
            prefix + East.value(f"{sep}bias", StringType),
            [out_channels],
            init=bias_init,
            trainable=trainable,
            decay=bias_decay,
            lr_scale=lr_scale,
        )
        return self.conv2d_op(
            x,
            w,
            bias=b_ref,
            stride=stride,
            dilation=dilation,
            groups=groups,
            name=prefix if name is not None else None,
        )

    def avg_pool1d(
        self,
        x: TensorRef | StringExpression | str,
        kernel: int | IntegerExpression,
        stride: int | IntegerExpression | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        if stride is None:
            k_expr = self._b.const(_as_int(kernel), IntegerType) if isinstance(kernel, Expression) else _as_int(kernel)
            st_expr = k_expr
        else:
            k_expr = _as_int(kernel)
            st_expr = _as_int(stride)
        return self._emit("avg_pool1d", "avg_pool1d", {"x": _ref_name(x), "kernel": k_expr, "stride": st_expr}, name)

    def max_pool1d(
        self,
        x: TensorRef | StringExpression | str,
        kernel: int | IntegerExpression,
        stride: int | IntegerExpression | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        if stride is None:
            k_expr = self._b.const(_as_int(kernel), IntegerType) if isinstance(kernel, Expression) else _as_int(kernel)
            st_expr = k_expr
        else:
            k_expr = _as_int(kernel)
            st_expr = _as_int(stride)
        return self._emit("max_pool1d", "max_pool1d", {"x": _ref_name(x), "kernel": k_expr, "stride": st_expr}, name)

    def max_pool2d(
        self,
        x: TensorRef | StringExpression | str,
        kernel: Any,
        stride: Any = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        kn = _as_int_pair(kernel, self._b)
        if stride is None:
            kn_bound = self._b.const(kn, ArrayType(IntegerType))
            st = kn_bound
            kn = kn_bound
        else:
            st = _as_int_pair(stride, self._b)
        return self._emit("max_pool2d", "max_pool2d", {"x": _ref_name(x), "kernel": kn, "stride": st}, name)

    def upsample_nearest(
        self,
        x: TensorRef | StringExpression | str,
        scale: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("upsample_nearest", "upsample_nearest", {"x": _ref_name(x), "scale": _as_int(scale)}, name)

    def upsample_linear(
        self,
        x: TensorRef | StringExpression | str,
        scale: int | IntegerExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("upsample_linear", "upsample_linear", {"x": _ref_name(x), "scale": _as_int(scale)}, name)

    def layer_norm_op(
        self,
        x: TensorRef | StringExpression | str,
        *,
        weight: Any = None,
        bias: Any = None,
        eps: float | int | FloatExpression = 1e-5,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "layer_norm",
            "layer_norm",
            {
                "x": _ref_name(x),
                "weight": _as_option(weight, StringType, _ref_name),
                "bias": _as_option(bias, StringType, _ref_name),
                "eps": _as_float(eps),
            },
            name,
        )

    def layer_norm(
        self,
        x: TensorRef | StringExpression | str,
        dim: int | IntegerExpression,
        *,
        name: StringExpression | str | None = None,
        affine: bool | BooleanExpression = True,
        eps: float | int | FloatExpression = 1e-5,
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """LayerNorm auto-declaring ``{name}{sep}weight`` and ``{name}{sep}bias`` when ``affine`` is true."""
        prefix = self._layer_prefix("ln", name)
        sep = self._state.sep
        w = self._opt_param(
            affine,
            prefix + East.value(f"{sep}weight", StringType),
            [dim],
            init="ones",
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        b_ref = self._opt_param(
            affine,
            prefix + East.value(f"{sep}bias", StringType),
            [dim],
            init="zeros",
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        return self.layer_norm_op(x, weight=w, bias=b_ref, eps=eps, name=prefix if name is not None else None)

    def rms_norm_op(
        self,
        x: TensorRef | StringExpression | str,
        *,
        weight: Any = None,
        eps: float | int | FloatExpression = 1e-6,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "rms_norm",
            "rms_norm",
            {"x": _ref_name(x), "weight": _as_option(weight, StringType, _ref_name), "eps": _as_float(eps)},
            name,
        )

    def rms_norm(
        self,
        x: TensorRef | StringExpression | str,
        dim: int | IntegerExpression,
        *,
        name: StringExpression | str | None = None,
        affine: bool | BooleanExpression = True,
        eps: float | int | FloatExpression = 1e-6,
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """RMSNorm auto-declaring ``{name}{sep}weight`` when ``affine`` is true."""
        prefix = self._layer_prefix("rmsn", name)
        sep = self._state.sep
        w = self._opt_param(
            affine,
            prefix + East.value(f"{sep}weight", StringType),
            [dim],
            init="ones",
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        return self.rms_norm_op(x, weight=w, eps=eps, name=prefix if name is not None else None)

    def group_norm_op(
        self,
        x: TensorRef | StringExpression | str,
        groups: int | IntegerExpression,
        *,
        weight: Any = None,
        bias: Any = None,
        eps: float | int | FloatExpression = 1e-5,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "group_norm",
            "group_norm",
            {
                "x": _ref_name(x),
                "groups": _as_int(groups),
                "weight": _as_option(weight, StringType, _ref_name),
                "bias": _as_option(bias, StringType, _ref_name),
                "eps": _as_float(eps),
            },
            name,
        )

    def group_norm(
        self,
        x: TensorRef | StringExpression | str,
        groups: int | IntegerExpression,
        channels: int | IntegerExpression,
        *,
        name: StringExpression | str | None = None,
        affine: bool | BooleanExpression = True,
        eps: float | int | FloatExpression = 1e-5,
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """GroupNorm auto-declaring ``{name}{sep}weight`` and ``{name}{sep}bias`` when ``affine`` is true."""
        prefix = self._layer_prefix("gn", name)
        sep = self._state.sep
        w = self._opt_param(
            affine,
            prefix + East.value(f"{sep}weight", StringType),
            [channels],
            init="ones",
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        b_ref = self._opt_param(
            affine,
            prefix + East.value(f"{sep}bias", StringType),
            [channels],
            init="zeros",
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        return self.group_norm_op(x, groups, weight=w, bias=b_ref, eps=eps, name=prefix if name is not None else None)

    def embedding(
        self,
        index: TensorRef | StringExpression | str,
        num_embeddings: int | IntegerExpression,
        embedding_dim: int | IntegerExpression,
        *,
        name: StringExpression | str | None = None,
        init: Any = ("normal", 0.02),
        trainable: bool | BooleanExpression = True,
        decay: float | int | FloatExpression = 0.0,
        lr_scale: float | int | FloatExpression = 1.0,
    ) -> TensorRef:
        """Embedding lookup auto-declaring ``{name}{sep}weight`` ``[num_embeddings, embedding_dim]`` (``decay=0.0``)."""
        prefix = self._layer_prefix("emb", name)
        sep = self._state.sep
        w = self.param(
            prefix + East.value(f"{sep}weight", StringType),
            [num_embeddings, embedding_dim],
            init=init,
            trainable=trainable,
            decay=decay,
            lr_scale=lr_scale,
        )
        return self.gather(w, index, name=prefix if name is not None else None)

    # ---- Element-wise -------------------------------------------------------

    def _bin_dtype(self, a: Any, b: Any) -> str | None:
        da = a.dtype if isinstance(a, TensorRef) else None
        db = b.dtype if isinstance(b, TensorRef) else None
        if "float64" in (da, db):
            return "float64"
        return da or db

    def add(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("add", "add", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def sub(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("sub", "sub", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def mul(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("mul", "mul", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def div(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("div", "div", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def floor_div(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("floor_div", "floor_div", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="integer")

    def pow(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("pow", "pow", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def remainder(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("remainder", "remainder", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def maximum(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("maximum", "maximum", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def minimum(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("minimum", "minimum", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype=self._bin_dtype(a, b))

    def neg(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("neg", "neg", {"x": _ref_name(x)}, name, dtype=x.dtype if isinstance(x, TensorRef) else None)

    def abs(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("abs", "abs", {"x": _ref_name(x)}, name, dtype=x.dtype if isinstance(x, TensorRef) else None)

    def floor(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("floor", "floor", {"x": _ref_name(x)}, name)

    def ceil(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("ceil", "ceil", {"x": _ref_name(x)}, name)

    def round(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("round", "round", {"x": _ref_name(x)}, name)

    def exp(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("exp", "exp", {"x": _ref_name(x)}, name)

    def expm1(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("expm1", "expm1", {"x": _ref_name(x)}, name)

    def log(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("log", "log", {"x": _ref_name(x)}, name)

    def log1p(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("log1p", "log1p", {"x": _ref_name(x)}, name)

    def sqrt(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("sqrt", "sqrt", {"x": _ref_name(x)}, name)

    def erf(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("erf", "erf", {"x": _ref_name(x)}, name)

    def lgamma(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("lgamma", "lgamma", {"x": _ref_name(x)}, name)

    def softplus(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("softplus", "softplus", {"x": _ref_name(x)}, name)

    def sigmoid(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("sigmoid", "sigmoid", {"x": _ref_name(x)}, name)

    def tanh(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("tanh", "tanh", {"x": _ref_name(x)}, name)

    def relu(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("relu", "relu", {"x": _ref_name(x)}, name)

    def gelu(
        self,
        x: TensorRef | StringExpression | str,
        approximate: str | VariantExpression | EastVariant = "exact",
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("gelu", "gelu", {"x": _ref_name(x), "approximate": _as_enum(approximate, NnGeluType)}, name)

    def silu(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("silu", "silu", {"x": _ref_name(x)}, name)

    def clamp(
        self,
        x: TensorRef | StringExpression | str,
        min_val: float | int | FloatExpression | VariantExpression | None = None,
        max_val: float | int | FloatExpression | VariantExpression | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "clamp",
            "clamp",
            {
                "x": _ref_name(x),
                "min": _as_option(min_val, FloatType, _as_float),
                "max": _as_option(max_val, FloatType, _as_float),
            },
            name,
        )

    def sin(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("sin", "sin", {"x": _ref_name(x)}, name)

    def cos(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("cos", "cos", {"x": _ref_name(x)}, name)

    def nan_to_num(
        self,
        x: TensorRef | StringExpression | str,
        *,
        nan: float | int | FloatExpression = 0.0,
        posinf: float | int | FloatExpression = 0.0,
        neginf: float | int | FloatExpression = 0.0,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "nan_to_num",
            "nan_to_num",
            {"x": _ref_name(x), "nan": _as_float(nan), "posinf": _as_float(posinf), "neginf": _as_float(neginf)},
            name,
        )

    def is_nan(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("is_nan", "is_nan", {"x": _ref_name(x)}, name, dtype="boolean")

    def is_finite(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("is_finite", "is_finite", {"x": _ref_name(x)}, name, dtype="boolean")

    def normal_cdf(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("normal_cdf", "normal_cdf", {"x": _ref_name(x)}, name)

    def log_normal_cdf(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("log_normal_cdf", "log_normal_cdf", {"x": _ref_name(x)}, name)

    def normal_quantile(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("normal_quantile", "normal_quantile", {"x": _ref_name(x)}, name)

    def log1mexp(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("log1mexp", "log1mexp", {"x": _ref_name(x)}, name)

    def eq(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("eq", "eq", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def ne(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("ne", "ne", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def lt(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("lt", "lt", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def le(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("le", "le", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def gt(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("gt", "gt", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def ge(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("ge", "ge", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def logical_not(self, x: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("logical_not", "logical_not", {"x": _ref_name(x)}, name, dtype="boolean")

    def logical_and(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("logical_and", "logical_and", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    def logical_or(self, a: TensorRef | StringExpression | str, b: TensorRef | StringExpression | str, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("logical_or", "logical_or", {"a": _ref_name(a), "b": _ref_name(b)}, name, dtype="boolean")

    # ---- Along an axis ------------------------------------------------------

    def sum(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("sum", "sum", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def mean(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("mean", "mean", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def max(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("max", "max", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def min(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("min", "min", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def logsumexp(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("logsumexp", "logsumexp", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def softmax(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("softmax", "softmax", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def log_softmax(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("log_softmax", "log_softmax", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def cumsum(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("cumsum", "cumsum", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def cummax(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("cummax", "cummax", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def cummin(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("cummin", "cummin", {"x": _ref_name(x), "axis": _as_int(axis)}, name)

    def argmax(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("argmax", "argmax", {"x": _ref_name(x), "axis": _as_int(axis)}, name, dtype="integer")

    def argmin(self, x: TensorRef | StringExpression | str, axis: int | IntegerExpression, name: StringExpression | str | None = None) -> TensorRef:
        return self._emit("argmin", "argmin", {"x": _ref_name(x), "axis": _as_int(axis)}, name, dtype="integer")

    def argsort(
        self,
        x: TensorRef | StringExpression | str,
        axis: int | IntegerExpression,
        descending: bool | BooleanExpression = False,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "argsort",
            "argsort",
            {"x": _ref_name(x), "axis": _as_int(axis), "descending": _as_bool(descending)},
            name,
            dtype="integer",
        )

    # ---- Attention ----------------------------------------------------------

    def attention(
        self,
        q: TensorRef | StringExpression | str,
        k: TensorRef | StringExpression | str,
        v: TensorRef | StringExpression | str,
        heads: int | IntegerExpression,
        *,
        mask: Any = "none",
        bias: Any = None,
        scale: float | int | FloatExpression | VariantExpression | None = None,
        dropout: Any = "none",
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "attn",
            "attention",
            {
                "q": _ref_name(q),
                "k": _ref_name(k),
                "v": _ref_name(v),
                "heads": _as_int(heads),
                "mask": _as_mask(mask),
                "bias": _as_option(bias, StringType, _ref_name),
                "scale": _as_option(scale, FloatType, _as_float),
                "dropout": _as_attention_dropout(dropout),
            },
            name,
        )

    def rotary(
        self,
        x: TensorRef | StringExpression | str,
        positions: TensorRef | StringExpression | str,
        heads: int | IntegerExpression,
        *,
        base: float | int | FloatExpression = 10000.0,
        convention: str | VariantExpression | EastVariant = "halves",
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit(
            "rotary",
            "rotary",
            {
                "x": _ref_name(x),
                "positions": _ref_name(positions),
                "heads": _as_int(heads),
                "base": _as_float(base),
                "convention": _as_enum(convention, NnRotaryType),
            },
            name,
        )

    # ---- Training and noise -------------------------------------------------

    def dropout(
        self,
        x: TensorRef | StringExpression | str,
        p: float | int | FloatExpression,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("dropout", "dropout", {"x": _ref_name(x), "p": _as_float(p)}, name)

    def stop_gradient(
        self,
        x: TensorRef | StringExpression | str,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        return self._emit("stop_grad", "stop_gradient", {"x": _ref_name(x)}, name)

    def random_normal(
        self,
        like: TensorRef | StringExpression | str,
        *,
        keys: Any = None,
        dtype: str | VariantExpression | EastVariant | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        dt = dtype if isinstance(dtype, str) else None
        return self._emit(
            "randn",
            "random_normal",
            {
                "like": _ref_name(like),
                "keys": _as_option(keys, StringType, _ref_name),
                "dtype": _as_option(dtype, NnDTypeType, lambda d: _as_enum(d, NnDTypeType)),
            },
            name,
            dtype=dt,
        )

    def random_uniform(
        self,
        like: TensorRef | StringExpression | str,
        *,
        keys: Any = None,
        dtype: str | VariantExpression | EastVariant | None = None,
        name: StringExpression | str | None = None,
    ) -> TensorRef:
        dt = dtype if isinstance(dtype, str) else None
        return self._emit(
            "randu",
            "random_uniform",
            {
                "like": _ref_name(like),
                "keys": _as_option(keys, StringType, _ref_name),
                "dtype": _as_option(dtype, NnDTypeType, lambda d: _as_enum(d, NnDTypeType)),
            },
            name,
            dtype=dt,
        )

    # ---- Structure ----------------------------------------------------------

    def call(
        self,
        module: StringExpression | str,
        inputs: Mapping[str, TensorRef | StringExpression | str] | DictExpression,
        *,
        prefix: StringExpression | str = "",
        training: bool | BooleanExpression | VariantExpression | None = None,
        precision: str | VariantExpression | EastVariant | None = None,
        name: StringExpression | str | None = None,
    ) -> MultiOutputRef:
        """Invoke a registered sub-module (``prefix=""`` resolves top-level parameter names directly)."""
        ref = self._emit(
            "call",
            "call",
            {
                "module": _as_str(module),
                "prefix": _as_str(prefix),
                "inputs": _as_ref_dict(inputs),
                "training": _as_option(training, BooleanType, _as_bool),
                "precision": _as_option(precision, NnPrecisionType, lambda p: _as_enum(p, NnPrecisionType)),
            },
            name,
        )
        return MultiOutputRef(self, ref.name)

    def loop(
        self,
        body: Expression | Callable[[Block, NetBuilder], Any],
        carried: Mapping[str, TensorRef | StringExpression | str] | DictExpression,
        *,
        inputs: Mapping[str, TensorRef | StringExpression | str] | DictExpression | None = None,
        step: StringExpression | str | VariantExpression | None = None,
        steps: int | IntegerExpression | tuple[StringExpression | str, int | IntegerExpression] | VariantExpression,
        name: StringExpression | str | None = None,
    ) -> MultiOutputRef:
        """Iterate a body ``NetType`` (or block-first ``(b, sub) -> outputs`` callback) over carried tensors."""
        if callable(body) and not isinstance(body, Expression):
            sub = NetBuilder(self._b, sep=self._state.sep)
            outs = body(self._b, sub)
            body_net: Expression = (
                outs if isinstance(outs, Expression) and is_type_equal(outs.east_type, NetType) else sub.build(outs)
            )
        else:
            if not isinstance(body, Expression) or not is_type_equal(body.east_type, NetType):
                raise ExpressionError("loop() body expects a NetType expression or a (b, sub) callback")
            body_net = body
        ref = self._emit(
            "loop",
            "loop",
            {
                "body": body_net,
                "carried": _as_ref_dict(carried),
                "inputs": _as_ref_dict(inputs) if inputs is not None else East.value({}, DictType(StringType, StringType)),
                "step": _as_option(step, StringType, _as_str),
                "steps": _as_steps(steps),
            },
            name,
        )
        return MultiOutputRef(self, ref.name)


__all__ = [
    "MultiOutputRef",
    "NetBuilder",
    "TensorRef",
    "pack_bool",
    "pack_float",
    "pack_float64",
    "pack_int",
    "param_spec",
    "run_config",
    "train_config",
    "unwrap_bool",
    "unwrap_bool_matrix",
    "unwrap_bool_vector",
    "unwrap_float",
    "unwrap_float64",
    "unwrap_float64_matrix",
    "unwrap_float64_vector",
    "unwrap_float_matrix",
    "unwrap_float_vector",
    "unwrap_int",
    "unwrap_int_matrix",
    "unwrap_int_vector",
]
