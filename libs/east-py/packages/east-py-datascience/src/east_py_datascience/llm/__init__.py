#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Large Language Model (LLM) inference and LoRA SFT / GRPO fine-tuning for East."""

from east_py_datascience.llm.finetuning_impl import (
    llm_export_gguf_lora,
    llm_finetune_grpo,
    llm_finetune_sft,
    llm_finetuning_impl,
)
from east_py_datascience.llm.inference_impl import (
    llm_generate,
    llm_generate_batch,
    llm_generate_batch_typed,
    llm_generate_typed,
    llm_inference_impl,
    llm_info,
    llm_score_logprobs,
)
from east_py_datascience.llm.types import (
    LlmBaseModelRefType,
    LlmChatProtocolType,
    LlmGrpoConfigType,
    LlmInferConfigType,
    LlmLoraConfigType,
    LlmMessageType,
    LlmModelBlobType,
    LlmModelInfoType,
    LlmReasoningEffortType,
    LlmReasoningType,
    LlmSftConfigType,
    LlmTextResponseType,
    LlmTrainResultType,
    LlmTrainStepMetricType,
    LlmUsageType,
    NnDeviceType,
    llm_grpo_prompt_type,
    llm_sft_example_type,
    llm_typed_candidate_type,
    llm_typed_response_type,
)

llm_impl = [*llm_inference_impl, *llm_finetuning_impl]

__all__ = [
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
    "llm_export_gguf_lora",
    "llm_finetune_grpo",
    "llm_finetune_sft",
    "llm_finetuning_impl",
    "llm_generate",
    "llm_generate_batch",
    "llm_generate_batch_typed",
    "llm_generate_typed",
    "llm_grpo_prompt_type",
    "llm_impl",
    "llm_inference_impl",
    "llm_info",
    "llm_score_logprobs",
    "llm_sft_example_type",
    "llm_typed_candidate_type",
    "llm_typed_response_type",
]
