/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Large Language Model (LLM) East types split across:
 * - **Inference** (`LlmInference`, implemented by both `east-c-datascience` and
 *   `east-py-datascience`): model references, messages, inference decoding
 *   config, typed responses, and portable `E3LLM001` LoRA adapter blobs.
 * - **Fine-tuning** (`LlmFinetuning`, implemented by `east-py-datascience`
 *   only): LoRA config, SFT/GRPO examples & configs, and training telemetry.
 *
 * Reuses `NnDeviceType` (`cpu | cuda | auto`) from `nn/types.ts`.
 *
 * @module
 */

import {
    ArrayType,
    BlobType,
    BooleanType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    StringType,
    StructType,
    VariantType,
    type EastType,
} from "@elaraai/east";
import { NnDeviceType } from "../nn/types.js";

// ============================================================================
// Chat Protocol & Model Reference (Shared by LlmInference & LlmFinetuning)
// ============================================================================

/**
 * Chat and reasoning template protocol:
 * - `atem`: Meta Muse Glimmer ATEM protocol (`to=self` private reasoning channel + `to=user` final channel)
 * - `chatml`: ChatML (`<|im_start|>` / `<|im_end|>`)
 * - `llama3`: Llama 3 header template (`<|start_header_id|>` / `<|eot_id|>`)
 * - `raw`: pass message contents directly without chat-template wrapping
 */
export const LlmChatProtocolType = VariantType({
    atem: NullType,
    chatml: NullType,
    llama3: NullType,
    raw: NullType,
});

/** Reasoning strength / effort level for reasoning-capable protocols such as ATEM. */
export const LlmReasoningEffortType = VariantType({
    none: NullType,
    low: NullType,
    medium: NullType,
    high: NullType,
    xhigh: NullType,
});

/** Conversation message role. */
export const LlmRoleType = VariantType({
    system: NullType,
    user: NullType,
    assistant: NullType,
    tool: NullType,
});

/** One chat turn, optionally carrying an assistant private reasoning trace. */
export const LlmMessageType = StructType({
    role: LlmRoleType,
    content: StringType,
    reasoning: OptionType(StringType),
});

/**
 * Immutable base model reference resolved against `EAST_LLM_MODEL_DIR` on the
 * runner (keeps multi-GB base weights out of e3 objects while pinning exact
 * model identity and optional SHA-256 verification).
 */
export const LlmBaseModelRefType = StructType({
    id: StringType,
    gguf_path: StringType,
    sha256: OptionType(StringType),
    chat_protocol: LlmChatProtocolType,
});

/**
 * Portable `E3LLM001` binary LoRA adapter artifact carrying a GGUF v3 LoRA
 * payload produced by `LlmFinetuning` and loaded by `LlmInference` on both
 * `east-c-datascience` and `east-py-datascience`.
 */
export const LlmModelBlobType = VariantType({
    llm_lora: BlobType,
});

// ============================================================================
// Inference Configuration & Responses (LlmInference — C + Python)
// ============================================================================

/**
 * Explicit inference configuration — every sampling, context, threading,
 * adapter scaling, grammar, and device knob is actively honored.
 */
export const LlmInferConfigType = StructType({
    device: NnDeviceType,
    n_gpu_layers: OptionType(IntegerType),
    n_ctx: IntegerType,
    n_batch: IntegerType,
    n_threads: OptionType(IntegerType),
    max_tokens: IntegerType,
    temperature: FloatType,
    top_p: FloatType,
    top_k: IntegerType,
    min_p: FloatType,
    repeat_penalty: FloatType,
    seed: IntegerType,
    reasoning_effort: LlmReasoningEffortType,
    lora_scale: FloatType,
    stop: ArrayType(StringType),
    grammar_override: OptionType(StringType),
});

/** Token accounting, latency, throughput, and resolved backend telemetry. */
export const LlmUsageType = StructType({
    prompt_tokens: IntegerType,
    reasoning_tokens: IntegerType,
    completion_tokens: IntegerType,
    latency_ms: FloatType,
    tokens_per_sec: FloatType,
    device_used: StringType,
});

/** Response from unconstrained generation (`llm_generate` / `llm_generate_batch`). */
export const LlmTextResponseType = StructType({
    text: StringType,
    reasoning: OptionType(StringType),
    raw_output: StringType,
    finish_reason: StringType,
    usage: LlmUsageType,
});

/**
 * Build the concrete East response type for `llm_generate_typed<T>` /
 * `llm_generate_batch_typed<T>`. Carries either the strictly decoded `some(T)`
 * or the exact RFC 6901 `parse_error` / `parse_pointer` without aborting
 * multi-example evaluation batches.
 *
 * @typeParam T - The expected East output type
 * @param T - The East type whose JSON Schema constrains decoding
 * @returns The concrete typed response struct type
 */
export function llmTypedResponseType<T extends EastType>(T: T) {
    return StructType({
        value: OptionType(T),
        parse_error: OptionType(StringType),
        parse_pointer: OptionType(StringType),
        raw_json: StringType,
        reasoning: OptionType(StringType),
        finish_reason: StringType,
        usage: LlmUsageType,
    });
}

/** Static model metadata and available hardware backends reported by `llm_info`. */
export const LlmModelInfoType = StructType({
    id: StringType,
    architecture: StringType,
    param_count: IntegerType,
    context_length: IntegerType,
    vocab_size: IntegerType,
    has_cuda: BooleanType,
    active_backends: ArrayType(StringType),
});

// ============================================================================
// Fine-Tuning Configuration & Telemetry (LlmFinetuning — Python Only)
// ============================================================================

/** LoRA adapter architecture hyperparameters. */
export const LlmLoraConfigType = StructType({
    rank: IntegerType,
    alpha: FloatType,
    dropout: FloatType,
    target_modules: ArrayType(StringType),
    use_rslora: BooleanType,
});

/**
 * Build the East type for a supervised fine-tuning example whose assistant
 * target is a typed East value `T` (serialized canonically via East JSON into
 * the final assistant turn during `LlmFinetuning.sft`).
 */
export function llmSftExampleType<T extends EastType>(T: T) {
    return StructType({
        id: StringType,
        messages: ArrayType(LlmMessageType),
        target: T,
        reasoning: OptionType(StringType),
        reasoning_effort: LlmReasoningEffortType,
        weight: FloatType,
    });
}

/** Supervised LoRA fine-tuning configuration (`llm_finetune_sft`). */
export const LlmSftConfigType = StructType({
    device: NnDeviceType,
    lora: LlmLoraConfigType,
    max_seq_len: IntegerType,
    epochs: IntegerType,
    micro_batch_size: IntegerType,
    grad_accum_steps: IntegerType,
    learning_rate: FloatType,
    min_learning_rate: FloatType,
    warmup_ratio: FloatType,
    weight_decay: FloatType,
    max_grad_norm: FloatType,
    assistant_only_loss: BooleanType,
    gradient_checkpointing: BooleanType,
    eval_every_steps: OptionType(IntegerType),
    seed: IntegerType,
});

/**
 * Build the East type for a GRPO rollout candidate decoded strictly against
 * `T` via East's `JsonReader` before invoking the East `reward_fn`.
 *
 * When decoding fails, `value` is `none` and `parse_error` / `parse_pointer`
 * carry the exact `JsonReader` failure message and RFC 6901 pointer so the
 * reward function knows precisely why and where the completion broke.
 */
export function llmTypedCandidateType<T extends EastType>(T: T) {
    return StructType({
        value: OptionType(T),
        parse_error: OptionType(StringType),
        parse_pointer: OptionType(StringType),
        raw_json: StringType,
        reasoning: OptionType(StringType),
    });
}

/**
 * Build the East type for a GRPO prompt carrying structured verifier context
 * `C` (passed directly to `reward_fn` without string serialization).
 */
export function llmGrpoPromptType<C extends EastType>(C: C) {
    return StructType({
        id: StringType,
        messages: ArrayType(LlmMessageType),
        reasoning_effort: LlmReasoningEffortType,
        context: C,
    });
}

/** GRPO reinforcement-learning configuration (`llm_finetune_grpo`). */
export const LlmGrpoConfigType = StructType({
    device: NnDeviceType,
    lora: LlmLoraConfigType,
    max_prompt_len: IntegerType,
    max_completion_len: IntegerType,
    group_size: IntegerType,
    num_steps: IntegerType,
    prompts_per_step: IntegerType,
    learning_rate: FloatType,
    min_learning_rate: FloatType,
    warmup_ratio: FloatType,
    weight_decay: FloatType,
    max_grad_norm: FloatType,
    kl_beta: FloatType,
    clip_eps: FloatType,
    temperature: FloatType,
    top_p: FloatType,
    guided_decoding: BooleanType,
    grammar_override: OptionType(StringType),
    gradient_checkpointing: BooleanType,
    seed: IntegerType,
});

/** Per-step training metric entry recorded by `llm_finetune_sft` and `llm_finetune_grpo`. */
export const LlmTrainStepMetricType = StructType({
    step: IntegerType,
    epoch: FloatType,
    loss: FloatType,
    eval_loss: OptionType(FloatType),
    mean_reward: OptionType(FloatType),
    reward_std: OptionType(FloatType),
    kl: OptionType(FloatType),
    learning_rate: FloatType,
    tokens_per_sec: FloatType,
});

/** Return value of `llm_finetune_sft` and `llm_finetune_grpo`. */
export const LlmTrainResultType = StructType({
    adapter: LlmModelBlobType,
    history: ArrayType(LlmTrainStepMetricType),
    best_step: IntegerType,
    total_tokens: IntegerType,
    wall_seconds: FloatType,
});

/** Inference-only East types (supported on both `east-c-datascience` and `east-py-datascience`). */
export const LlmInferenceTypes = {
    NnDeviceType,
    LlmChatProtocolType,
    LlmReasoningEffortType,
    LlmRoleType,
    LlmMessageType,
    LlmBaseModelRefType,
    LlmModelBlobType,
    LlmInferConfigType,
    LlmUsageType,
    LlmTextResponseType,
    llmTypedResponseType,
    LlmModelInfoType,
} as const;

/** Fine-tuning East types (`east-py-datascience` only). */
export const LlmFinetuningTypes = {
    LlmLoraConfigType,
    llmSftExampleType,
    LlmSftConfigType,
    llmTypedCandidateType,
    llmGrpoPromptType,
    LlmGrpoConfigType,
    LlmTrainStepMetricType,
    LlmTrainResultType,
} as const;
