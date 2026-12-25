#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""East LLM platform functions.

Language-model inference, schema-guided typed decoding, and LoRA fine-tuning
(SFT and GRPO) for East programs running in Python, on PyTorch. The East types
and the shared suites are ``@elaraai/east-llm``; ``east-c-llm`` runs the
inference half on llama.cpp.
"""

from importlib.metadata import PackageNotFoundError, version

from east_py_llm.finetuning_impl import (
    llm_export_gguf_lora,
    llm_finetune_grpo,
    llm_finetune_sft,
    llm_finetuning_impl,
)
from east_py_llm.inference_impl import (
    llm_generate,
    llm_generate_batch,
    llm_generate_batch_typed,
    llm_generate_typed,
    llm_inference_impl,
    llm_info,
    llm_score_logprobs,
)
from east_py_llm.types import (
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

try:
    __version__ = version("elaraai-east-py-llm")
except PackageNotFoundError:  # a source checkout that is not installed
    __version__ = "0.0.0"

# Every platform function: what `east-py run -p east_py_llm` registers
platform = [*llm_inference_impl, *llm_finetuning_impl]

__all__ = [
    "__version__",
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
    "llm_inference_impl",
    "llm_info",
    "llm_score_logprobs",
    "llm_sft_example_type",
    "llm_typed_candidate_type",
    "llm_typed_response_type",
    "platform",
]
