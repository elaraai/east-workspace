#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""East types for inference (C and Python) and fine-tuning (Python only).

Mirrors ``@elaraai/east-llm``'s ``src/types.ts`` and ``east-c-llm`` field for
field so programs execute identically across Python and C++ runners. Reuses
``NnDeviceType`` (``cpu | cuda | auto``) from ``east_py_datascience.nn.types``.
"""

from __future__ import annotations

from east.types.types import (
    ArrayType,
    BlobType,
    BooleanType,
    EastType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
)
from east_py_datascience._common import extra_guard
from east_py_datascience.nn.types import NnDeviceType

_check_llm_support = extra_guard("torch", "torch", "LLM", package="east-py-llm")

LlmChatProtocolType = VariantType(
    [
        ("atem", NullType),
        ("chatml", NullType),
        ("llama3", NullType),
        ("raw", NullType),
    ]
)

LlmReasoningEffortType = VariantType(
    [
        ("low", NullType),
        ("medium", NullType),
        ("high", NullType),
        ("xhigh", NullType),
    ]
)

LlmReasoningType = StructType(
    [
        ("effort", LlmReasoningEffortType),
        ("text", StringType),
    ]
)

LlmMessageType = VariantType(
    [
        ("system", StringType),
        ("user", StringType),
        (
            "assistant",
            StructType(
                [
                    ("content", StringType),
                    ("reasoning", OptionType(StringType)),
                ]
            ),
        ),
        ("tool", StringType),
    ]
)

LlmBaseModelRefType = StructType(
    [
        ("id", StringType),
        ("gguf_path", StringType),
        ("sha256", OptionType(StringType)),
        ("chat_protocol", LlmChatProtocolType),
    ]
)

LlmModelBlobType = VariantType(
    [
        ("llm_lora", BlobType),
    ]
)

LlmInferConfigType = StructType(
    [
        ("device", NnDeviceType),
        ("n_gpu_layers", OptionType(IntegerType)),
        ("n_ctx", IntegerType),
        ("n_batch", IntegerType),
        ("n_threads", OptionType(IntegerType)),
        ("max_tokens", IntegerType),
        ("temperature", FloatType),
        ("top_p", FloatType),
        ("top_k", IntegerType),
        ("min_p", FloatType),
        ("repeat_penalty", FloatType),
        ("seed", IntegerType),
        ("reasoning_effort", OptionType(LlmReasoningEffortType)),
        ("lora_scale", FloatType),
        ("stop", ArrayType(StringType)),
        ("grammar_override", OptionType(StringType)),
    ]
)

LlmUsageType = StructType(
    [
        ("prompt_tokens", IntegerType),
        ("reasoning_tokens", IntegerType),
        ("completion_tokens", IntegerType),
        ("latency_ms", FloatType),
        ("tokens_per_sec", FloatType),
        ("device_used", StringType),
    ]
)

LlmTextResponseType = StructType(
    [
        ("text", StringType),
        ("reasoning", OptionType(StringType)),
        ("raw_output", StringType),
        ("finish_reason", StringType),
        ("usage", LlmUsageType),
    ]
)


def llm_typed_response_type(value_type: EastType | str) -> EastType:
    """Build the East response struct type for ``llm_generate_typed<T>``."""
    return StructType(
        [
            ("value", OptionType(value_type)),  # type: ignore[arg-type]
            ("parse_error", OptionType(StringType)),
            ("parse_pointer", OptionType(StringType)),
            ("raw_json", StringType),
            ("reasoning", OptionType(StringType)),
            ("finish_reason", StringType),
            ("usage", LlmUsageType),
        ]
    )


LlmModelInfoType = StructType(
    [
        ("id", StringType),
        ("architecture", StringType),
        ("param_count", IntegerType),
        ("context_length", IntegerType),
        ("vocab_size", IntegerType),
        ("has_cuda", BooleanType),
        ("active_backends", ArrayType(StringType)),
    ]
)

LlmLoraConfigType = StructType(
    [
        ("rank", IntegerType),
        ("alpha", FloatType),
        ("dropout", FloatType),
        ("target_modules", ArrayType(StringType)),
        ("use_rslora", BooleanType),
    ]
)

def llm_sft_example_type(value_type: EastType | str) -> EastType:
    """Build the East struct type for an SFT example whose assistant target is ``T``."""
    return StructType(
        [
            ("id", StringType),
            ("messages", ArrayType(LlmMessageType)),
            ("target", value_type),  # type: ignore[list-item]
            ("reasoning", OptionType(LlmReasoningType)),
            ("weight", FloatType),
        ]
    )

LlmSftConfigType = StructType(
    [
        ("device", NnDeviceType),
        ("lora", LlmLoraConfigType),
        ("max_seq_len", IntegerType),
        ("epochs", IntegerType),
        ("micro_batch_size", IntegerType),
        ("grad_accum_steps", IntegerType),
        ("learning_rate", FloatType),
        ("min_learning_rate", FloatType),
        ("warmup_ratio", FloatType),
        ("weight_decay", FloatType),
        ("max_grad_norm", FloatType),
        ("assistant_only_loss", BooleanType),
        ("gradient_checkpointing", BooleanType),
        ("eval_every_steps", OptionType(IntegerType)),
        ("seed", IntegerType),
    ]
)

def llm_typed_candidate_type(value_type: EastType | str) -> EastType:
    """Build the East struct type for a strictly decoded GRPO rollout candidate of type ``T``."""
    return StructType(
        [
            ("value", OptionType(value_type)),  # type: ignore[arg-type]
            ("parse_error", OptionType(StringType)),
            ("parse_pointer", OptionType(StringType)),
            ("raw_json", StringType),
            ("reasoning", OptionType(StringType)),
        ]
    )


def llm_grpo_prompt_type(context_type: EastType | str) -> EastType:
    """Build the East struct type for a GRPO prompt carrying typed context ``C``."""
    return StructType(
        [
            ("id", StringType),
            ("messages", ArrayType(LlmMessageType)),
            ("context", context_type),  # type: ignore[list-item]
        ]
    )


LlmGrpoConfigType = StructType(
    [
        ("device", NnDeviceType),
        ("lora", LlmLoraConfigType),
        ("max_prompt_len", IntegerType),
        ("max_completion_len", IntegerType),
        ("group_size", IntegerType),
        ("num_steps", IntegerType),
        ("prompts_per_step", IntegerType),
        ("learning_rate", FloatType),
        ("min_learning_rate", FloatType),
        ("warmup_ratio", FloatType),
        ("weight_decay", FloatType),
        ("max_grad_norm", FloatType),
        ("kl_beta", FloatType),
        ("clip_eps", FloatType),
        ("temperature", FloatType),
        ("top_p", FloatType),
        ("reasoning_effort", OptionType(LlmReasoningEffortType)),
        ("guided_decoding", BooleanType),
        ("grammar_override", OptionType(StringType)),
        ("gradient_checkpointing", BooleanType),
        ("seed", IntegerType),
    ]
)

LlmTrainStepMetricType = StructType(
    [
        ("step", IntegerType),
        ("epoch", FloatType),
        ("loss", FloatType),
        ("eval_loss", OptionType(FloatType)),
        ("mean_reward", OptionType(FloatType)),
        ("reward_std", OptionType(FloatType)),
        ("kl", OptionType(FloatType)),
        ("learning_rate", FloatType),
        ("tokens_per_sec", FloatType),
    ]
)

LlmTrainResultType = StructType(
    [
        ("adapter", LlmModelBlobType),
        ("history", ArrayType(LlmTrainStepMetricType)),
        ("best_step", IntegerType),
        ("total_tokens", IntegerType),
        ("wall_seconds", FloatType),
    ]
)

__all__ = [
    "_check_llm_support",
    "LlmBaseModelRefType",
    "LlmChatProtocolType",
    "LlmGrpoConfigType",
    "LlmInferConfigType",
    "LlmLoraConfigType",
    "LlmMessageType",
    "LlmModelBlobType",
    "LlmModelInfoType",
    "LlmReasoningEffortType",
    "LlmReasoningType",
    "LlmSftConfigType",
    "LlmTextResponseType",
    "LlmTrainResultType",
    "LlmTrainStepMetricType",
    "LlmUsageType",
    "NnDeviceType",
    "llm_grpo_prompt_type",
    "llm_sft_example_type",
    "llm_typed_candidate_type",
    "llm_typed_response_type",
]
