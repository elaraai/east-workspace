/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Barrel re-exporting the two split LLM platform libraries:
 * - {@link LlmInference} — cross-runner inference (`east-c-datascience` & `east-py-datascience`)
 * - {@link LlmFinetuning} — LoRA SFT & GRPO fine-tuning (`east-py-datascience`)
 *
 * @module
 */

export {
    LlmInference,
    llm_info,
    llm_generate,
    llm_generate_typed,
    llm_generate_batch,
    llm_generate_batch_typed,
    llm_score_logprobs,
} from "./inference.js";

export {
    LlmFinetuning,
    llm_export_gguf_lora,
    llm_finetune_sft,
    llm_finetune_grpo,
} from "./finetuning.js";

export {
    LlmInferenceTypes,
    LlmFinetuningTypes,
    LlmBaseModelRefType,
    LlmChatProtocolType,
    LlmGrpoConfigType,
    LlmInferConfigType,
    LlmLoraConfigType,
    LlmMessageType,
    LlmModelBlobType,
    LlmModelInfoType,
    LlmReasoningEffortType,
    LlmRoleType,
    LlmSftConfigType,
    LlmTextResponseType,
    LlmTrainResultType,
    LlmTrainStepMetricType,
    LlmUsageType,
    llmGrpoPromptType,
    llmSftExampleType,
    llmTypedCandidateType,
    llmTypedResponseType,
} from "./types.js";
