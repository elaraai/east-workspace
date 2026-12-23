#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""The neural-network types: a network as East data (#1357).

Twins of ``src/nn/nn.ts``, declared field for field so the platform
functions' signatures match the IR the TypeScript side exports. The
specification both interpreters follow is ``docs/neural-networks.md``.
"""

from __future__ import annotations

from typing import Any

from east.types.types import (
    ArrayType,
    BooleanType,
    DictType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    RecursiveType,
    SetType,
    StringType,
    StructType,
    VariantType,
    VectorType,
)

from east_py_datascience._common import extra_guard

# One guard for the whole nn package: torch runs the python interpreter.
_check_nn_support = extra_guard("torch", "torch", "Neural network")

# ============================================================================
# Tensors
# ============================================================================

NnDTypeType = VariantType([("float", NullType), ("float64", NullType), ("integer", NullType), ("boolean", NullType)])
"""An element type: ``float`` (f64 at rest, f32 in flight), ``float64`` (f64 throughout), ``integer`` (i64), ``boolean``."""

TensorType = StructType([("shape", ArrayType(IntegerType)), ("data", VectorType(FloatType))])
"""A float tensor: its shape and its elements in row-major order."""

IntegerTensorType = StructType([("shape", ArrayType(IntegerType)), ("data", VectorType(IntegerType))])
"""An integer tensor: its shape and its elements in row-major order."""

BooleanTensorType = StructType([("shape", ArrayType(IntegerType)), ("data", VectorType(BooleanType))])
"""A boolean tensor: its shape and its elements in row-major order."""

NnValueType = VariantType(
    [
        ("float", TensorType),
        ("float64", TensorType),
        ("integer", IntegerTensorType),
        ("boolean", BooleanTensorType),
    ]
)
"""A tensor of any element type: what a batch holds and what ``nn_run`` answers (``float`` and ``float64`` both carry f64 data at rest)."""

NnBatchType = DictType(StringType, NnValueType)
"""Input name → tensor; also ``nn_run``'s result, output name → tensor."""

NnWeightsType = DictType(StringType, TensorType)
"""Weight name → float tensor (``docs/neural-networks.md`` §1 names them)."""

# ============================================================================
# The network
# ============================================================================

NnInputSpecType = StructType([("dtype", NnDTypeType), ("rank", IntegerType)])
"""What an input must be: its element type and rank."""

NnInitType = VariantType(
    [
        ("zeros", NullType),
        ("ones", NullType),
        ("constant", FloatType),
        ("normal", FloatType),
        ("uniform", FloatType),
        ("xavier_uniform", NullType),
        ("xavier_normal", NullType),
        ("kaiming_uniform", NullType),
        ("kaiming_normal", NullType),
        ("trunc_normal", FloatType),
        ("orthogonal", FloatType),
    ]
)
"""How ``nn_init`` draws a parameter: ``normal`` is the standard deviation, ``uniform`` the bound of ``(-b, b)``, ``trunc_normal`` the standard deviation clipped to ``[-2σ, 2σ]``, ``orthogonal`` the gain."""

NnParamSpecType = StructType(
    [
        ("shape", ArrayType(IntegerType)),
        ("init", NnInitType),
        ("trainable", BooleanType),
        ("decay", FloatType),
        ("lr_scale", FloatType),
    ]
)
"""A parameter: its shape, its initialisation, whether training moves it, its weight-decay multiplier, and its learning-rate multiplier."""

NnAttentionDropoutType = VariantType(
    [
        ("none", NullType),
        ("fused", FloatType),
        ("deterministic", FloatType),
    ]
)
"""Post-softmax attention dropout during training: ``none``, ``fused`` (ATen SDPA dropout_p), or ``deterministic`` (SplitMix64 counter mask)."""

NnMaskType = VariantType(
    [
        ("none", NullType),
        ("causal", NullType),
        ("segments", StructType([("ids", StringType), ("causal", BooleanType)])),
        ("key_sets", StructType([("ptr", StringType), ("keys", StringType)])),
    ]
)
"""Which keys each query of an ``attention`` may attend to (spec §4, Attention)."""

NnReduceType = VariantType([("sum", NullType), ("mean", NullType), ("max", NullType), ("min", NullType)])
NnPadModeType = VariantType([("zeros", NullType), ("replicate", NullType)])
NnGeluType = VariantType([("exact", NullType), ("tanh", NullType)])
NnConstantType = VariantType(
    [("float", FloatType), ("float64", FloatType), ("integer", IntegerType), ("boolean", BooleanType)]
)
NnRotaryType = VariantType([("halves", NullType), ("interleaved", NullType)])
"""How ``rotary`` pairs the dimensions it turns: ``i`` with ``i + dh/2``, or ``2i`` with ``2i + 1``."""
NnPrecisionType = VariantType([("f32", NullType), ("bf16", NullType)])
NnStepsType = VariantType(
    [("fixed", IntegerType), ("until", StructType([("output", StringType), ("max", IntegerType)]))]
)

_Name = StringType  # an operand: an input, a parameter or an earlier node ("node.out" for a call's or loop's)


def nn_op_type(self: Any) -> Any:
    """The operation variant of a network whose sub-networks are ``self`` (spec §4)."""
    unary = StructType([("x", _Name)])
    binary = StructType([("a", _Name), ("b", _Name)])
    axis = StructType([("x", _Name), ("axis", IntegerType)])
    return VariantType(
        [
            # indexing and layout
            ("gather", StructType([("table", _Name), ("index", _Name)])),
            ("take_along", StructType([("x", _Name), ("index", _Name), ("axis", IntegerType)])),
            ("mask_select", StructType([("x", _Name), ("mask", _Name)])),
            ("mask_indices", StructType([("mask", _Name)])),
            ("repeat", StructType([("x", _Name), ("counts", _Name)])),
            ("range", StructType([("start", IntegerType), ("stop", _Name), ("step", IntegerType)])),
            ("searchsorted", StructType([("sorted", _Name), ("values", _Name), ("right", BooleanType)])),
            (
                "embedding_bag",
                StructType(
                    [
                        ("table", _Name),
                        ("index", _Name),
                        ("weights", OptionType(_Name)),
                        ("segments", _Name),
                        ("size", _Name),
                    ]
                ),
            ),
            (
                "segment_reduce",
                StructType([("x", _Name), ("segments", _Name), ("size", _Name), ("reduce", NnReduceType)]),
            ),
            ("segment_softmax", StructType([("x", _Name), ("segments", _Name)])),
            ("segment_log_softmax", StructType([("x", _Name), ("segments", _Name)])),
            ("scatter_add", StructType([("x", _Name), ("index", _Name), ("size", _Name)])),
            ("scatter_update", StructType([("target", _Name), ("index", _Name), ("values", _Name)])),
            ("concat", StructType([("inputs", ArrayType(_Name)), ("axis", IntegerType)])),
            (
                "split",
                StructType(
                    [("x", _Name), ("axis", IntegerType), ("sizes", ArrayType(IntegerType)), ("part", IntegerType)]
                ),
            ),
            (
                "slice",
                StructType(
                    [("x", _Name), ("axis", IntegerType), ("start", IntegerType), ("stop", OptionType(IntegerType))]
                ),
            ),
            (
                "pad",
                StructType(
                    [
                        ("x", _Name),
                        ("axis", IntegerType),
                        ("before", IntegerType),
                        ("after", IntegerType),
                        ("mode", NnPadModeType),
                    ]
                ),
            ),
            ("reshape", StructType([("x", _Name), ("shape", ArrayType(IntegerType))])),
            ("permute", StructType([("x", _Name), ("axes", ArrayType(IntegerType))])),
            ("broadcast", StructType([("x", _Name), ("like", _Name)])),
            ("where", StructType([("cond", _Name), ("a", _Name), ("b", _Name)])),
            ("constant", StructType([("value", NnConstantType)])),
            ("cast", StructType([("x", _Name), ("dtype", NnDTypeType)])),
            ("shape_of", StructType([("x", _Name), ("axis", IntegerType)])),
            # dense
            ("linear", StructType([("x", _Name), ("weight", _Name), ("bias", OptionType(_Name))])),
            ("einsum", StructType([("subscripts", StringType), ("inputs", ArrayType(_Name))])),
            (
                "conv1d",
                StructType(
                    [
                        ("x", _Name),
                        ("weight", _Name),
                        ("bias", OptionType(_Name)),
                        ("stride", IntegerType),
                        ("dilation", IntegerType),
                        ("groups", IntegerType),
                    ]
                ),
            ),
            (
                "conv2d",
                StructType(
                    [
                        ("x", _Name),
                        ("weight", _Name),
                        ("bias", OptionType(_Name)),
                        ("stride", ArrayType(IntegerType)),
                        ("dilation", ArrayType(IntegerType)),
                        ("groups", IntegerType),
                    ]
                ),
            ),
            ("avg_pool1d", StructType([("x", _Name), ("kernel", IntegerType), ("stride", IntegerType)])),
            ("max_pool1d", StructType([("x", _Name), ("kernel", IntegerType), ("stride", IntegerType)])),
            (
                "max_pool2d",
                StructType([("x", _Name), ("kernel", ArrayType(IntegerType)), ("stride", ArrayType(IntegerType))]),
            ),
            ("upsample_nearest", StructType([("x", _Name), ("scale", IntegerType)])),
            ("upsample_linear", StructType([("x", _Name), ("scale", IntegerType)])),
            (
                "layer_norm",
                StructType([("x", _Name), ("weight", OptionType(_Name)), ("bias", OptionType(_Name)), ("eps", FloatType)]),
            ),
            ("rms_norm", StructType([("x", _Name), ("weight", OptionType(_Name)), ("eps", FloatType)])),
            (
                "group_norm",
                StructType(
                    [
                        ("x", _Name),
                        ("groups", IntegerType),
                        ("weight", OptionType(_Name)),
                        ("bias", OptionType(_Name)),
                        ("eps", FloatType),
                    ]
                ),
            ),
            # element-wise
            ("add", binary),
            ("sub", binary),
            ("mul", binary),
            ("div", binary),
            ("floor_div", binary),
            ("pow", binary),
            ("remainder", binary),
            ("maximum", binary),
            ("minimum", binary),
            ("neg", unary),
            ("abs", unary),
            ("floor", unary),
            ("ceil", unary),
            ("round", unary),
            ("exp", unary),
            ("expm1", unary),
            ("log", unary),
            ("log1p", unary),
            ("sqrt", unary),
            ("erf", unary),
            ("lgamma", unary),
            ("softplus", unary),
            ("sigmoid", unary),
            ("tanh", unary),
            ("relu", unary),
            ("gelu", StructType([("x", _Name), ("approximate", NnGeluType)])),
            ("silu", unary),
            ("clamp", StructType([("x", _Name), ("min", OptionType(FloatType)), ("max", OptionType(FloatType))])),
            ("sin", unary),
            ("cos", unary),
            (
                "nan_to_num",
                StructType([("x", _Name), ("nan", FloatType), ("posinf", FloatType), ("neginf", FloatType)]),
            ),
            ("is_nan", unary),
            ("is_finite", unary),
            ("normal_cdf", unary),
            ("log_normal_cdf", unary),
            ("normal_quantile", unary),
            ("log1mexp", unary),
            ("eq", binary),
            ("ne", binary),
            ("lt", binary),
            ("le", binary),
            ("gt", binary),
            ("ge", binary),
            ("logical_not", unary),
            ("logical_and", binary),
            ("logical_or", binary),
            # along an axis
            ("sum", axis),
            ("mean", axis),
            ("max", axis),
            ("min", axis),
            ("logsumexp", axis),
            ("softmax", axis),
            ("log_softmax", axis),
            ("cumsum", axis),
            ("cummax", axis),
            ("cummin", axis),
            ("argmax", axis),
            ("argmin", axis),
            ("argsort", StructType([("x", _Name), ("axis", IntegerType), ("descending", BooleanType)])),
            # attention
            (
                "attention",
                StructType(
                    [
                        ("q", _Name),
                        ("k", _Name),
                        ("v", _Name),
                        ("heads", IntegerType),
                        ("mask", NnMaskType),
                        ("bias", OptionType(_Name)),
                        ("scale", OptionType(FloatType)),
                        ("dropout", NnAttentionDropoutType),
                    ]
                ),
            ),
            (
                "rotary",
                StructType(
                    [
                        ("x", _Name),
                        ("positions", _Name),
                        ("heads", IntegerType),
                        ("base", FloatType),
                        ("convention", NnRotaryType),
                    ]
                ),
            ),
            # training and noise
            ("dropout", StructType([("x", _Name), ("p", FloatType)])),
            ("stop_gradient", unary),
            ("random_normal", StructType([("like", _Name), ("keys", OptionType(_Name)), ("dtype", OptionType(NnDTypeType))])),
            ("random_uniform", StructType([("like", _Name), ("keys", OptionType(_Name)), ("dtype", OptionType(NnDTypeType))])),
            # structure
            (
                "call",
                StructType(
                    [
                        ("module", StringType),
                        ("prefix", StringType),
                        ("inputs", DictType(StringType, _Name)),
                        ("training", OptionType(BooleanType)),
                        ("precision", OptionType(NnPrecisionType)),
                    ]
                ),
            ),
            (
                "loop",
                StructType(
                    [
                        ("body", self),
                        ("carried", DictType(StringType, _Name)),
                        ("inputs", DictType(StringType, _Name)),
                        ("step", OptionType(StringType)),
                        ("steps", NnStepsType),
                    ]
                ),
            ),
        ]
    )


NetType = RecursiveType(
    lambda self: StructType(
        [
            ("inputs", DictType(StringType, NnInputSpecType)),
            ("params", DictType(StringType, NnParamSpecType)),
            ("modules", DictType(StringType, self)),
            ("nodes", ArrayType(StructType([("name", StringType), ("op", nn_op_type(self))]))),
            ("outputs", DictType(StringType, StringType)),
        ]
    )
)
"""A network as data: inputs, parameters, sub-networks, nodes in dependency order, outputs (spec §1)."""

NnOpType = nn_op_type(NetType)
"""Unrolled operation variant type for nodes in a :data:`NetType`."""

NnNodeType = StructType([("name", StringType), ("op", NnOpType)])
"""Unrolled node struct type ``{ name, op }`` in a :data:`NetType`."""

# ============================================================================
# Running and training
# ============================================================================

NnDeviceType = VariantType([("cpu", NullType), ("cuda", NullType), ("auto", NullType)])
"""Where to run: ``auto`` is CUDA when the runtime's torch build finds a GPU, else the CPU; ``cuda`` is an error without one."""

NnRunConfigType = StructType(
    [
        ("device", NnDeviceType),
        ("seed", IntegerType),
        ("training", BooleanType),
        ("precision", NnPrecisionType),
    ]
)
"""``nn_run``'s configuration: the device, the seed of the random operations, whether dropout is on, and the forward precision."""

NnOptimizerType = VariantType(
    [
        (
            "adamw",
            StructType(
                [
                    ("lr", FloatType),
                    ("beta1", FloatType),
                    ("beta2", FloatType),
                    ("eps", FloatType),
                    ("weight_decay", FloatType),
                ]
            ),
        )
    ]
)
NnScheduleUnitType = VariantType([("step", NullType), ("epoch", NullType)])
"""What a schedule counts: every optimiser step, or each epoch."""

NnScheduleType = VariantType(
    [
        ("constant", NullType),
        (
            "warmup_cosine",
            StructType([("warmup_steps", IntegerType), ("min_lr", FloatType), ("unit", NnScheduleUnitType)]),
        ),
        ("warmup_linear", StructType([("warmup_steps", IntegerType), ("unit", NnScheduleUnitType)])),
        (
            "reduce_on_plateau",
            StructType(
                [
                    ("factor", FloatType),
                    ("patience", IntegerType),
                    ("min_lr", FloatType),
                    ("threshold", FloatType),
                ]
            ),
        ),
    ]
)
NnValidationType = StructType([("value", StringType), ("weight", OptionType(StringType))])
"""What early stopping and validation metrics read: Σ value / Σ weight over the validation batches (weight 1 per batch when ``none``)."""

NnEmaType = StructType([("decay", FloatType), ("warmup", BooleanType)])
"""An exponential moving average of the weights: its decay, warmed up as ``min(decay, (1 + s)/(10 + s))`` when asked."""

NnSelectType = VariantType([("best", NullType), ("last", NullType)])
"""Which epoch's weights ``nn_train`` returns: ``best`` or ``last``."""

NnTrainConfigType = StructType(
    [
        ("loss", StringType),
        ("loss_weight", OptionType(StringType)),
        ("validation", OptionType(NnValidationType)),
        ("metrics", DictType(StringType, NnValidationType)),
        ("optimizer", NnOptimizerType),
        ("schedule", NnScheduleType),
        ("clip_norm", OptionType(FloatType)),
        ("ema", OptionType(NnEmaType)),
        ("shuffle", BooleanType),
        ("epochs", IntegerType),
        ("patience", OptionType(IntegerType)),
        ("select", NnSelectType),
        ("grad_accum_steps", IntegerType),
        ("precision", NnPrecisionType),
        ("seed", IntegerType),
        ("device", NnDeviceType),
        ("recompute", SetType(StringType)),
        ("progress", OptionType(IntegerType)),
    ]
)
"""``nn_train``'s configuration (spec §5)."""

NnTrainHistoryType = StructType(
    [
        ("epoch", IntegerType),
        ("loss", FloatType),
        ("validation", OptionType(FloatType)),
        ("metrics", DictType(StringType, OptionType(FloatType))),
        ("learning_rate", FloatType),
    ]
)
NnTrainResultType = StructType(
    [("weights", NnWeightsType), ("history", ArrayType(NnTrainHistoryType)), ("best_epoch", IntegerType)]
)
"""What ``nn_train`` answers: the selected epoch's weights, one history entry per epoch run, the best/selected epoch."""

__all__ = [
    "BooleanTensorType",
    "IntegerTensorType",
    "NetType",
    "NnAttentionDropoutType",
    "NnBatchType",
    "NnConstantType",
    "NnDTypeType",
    "NnDeviceType",
    "NnEmaType",
    "NnGeluType",
    "NnInitType",
    "NnInputSpecType",
    "NnMaskType",
    "NnNodeType",
    "NnOpType",
    "NnOptimizerType",
    "NnPadModeType",
    "NnParamSpecType",
    "NnPrecisionType",
    "NnReduceType",
    "NnRotaryType",
    "NnRunConfigType",
    "NnScheduleType",
    "NnScheduleUnitType",
    "NnSelectType",
    "NnStepsType",
    "NnTrainConfigType",
    "NnTrainHistoryType",
    "NnTrainResultType",
    "NnValidationType",
    "NnValueType",
    "NnWeightsType",
    "TensorType",
    "nn_op_type",
]
