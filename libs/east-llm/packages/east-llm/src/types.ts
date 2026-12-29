/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Large Language Model (LLM) East types for {@link LLM}:
 * - **Inference** (implemented by both `east-c-llm` and `east-py-llm`): model references, messages, inference decoding
 *   config, typed responses, and portable `E3LLM001` LoRA adapter blobs.
 * - **Fine-tuning** (implemented by `east-py-llm` only): LoRA config,
 *   SFT/GRPO examples & configs, and training telemetry.
 *
 * Reuses `NnDeviceType` (`cpu | cuda | auto`) from `@elaraai/east-py-datascience`.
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
import { NnDeviceType } from "@elaraai/east-py-datascience";

// ============================================================================
// Chat Protocol, Messages & Model Reference (Shared by Inference & Fine-tuning)
// ============================================================================

/**
 * Chat and reasoning template protocol:
 * - `atem`: Meta Muse Glimmer ATEM protocol (`to=self` private reasoning channel + `to=user` final channel)
 * - `chatml`: ChatML (`<|im_start|>` / `<|im_end|>`)
 * - `llama3`: Llama 3 header template (`<|start_header_id|>` / `<|eot_id|>`)
 * - `raw`: pass message contents directly without chat-template wrapping, a line to a message
 */
export const LlmChatProtocolType = VariantType({
    atem: NullType,
    chatml: NullType,
    llama3: NullType,
    raw: NullType,
});

/**
 * Reasoning strength / effort level for reasoning-capable protocols such as ATEM.
 * Wrapped in `OptionType(LlmReasoningEffortType)` wherever reasoning is optional
 * (`none` means no reasoning; `some(variant("low" | ...))` enables it).
 */
export const LlmReasoningEffortType = VariantType({
    low: NullType,
    medium: NullType,
    high: NullType,
    xhigh: NullType,
});

/** Reasoning effort paired with its private reasoning trace text for SFT targets. */
export const LlmReasoningType = StructType({
    effort: LlmReasoningEffortType,
    text: StringType,
});

/**
 * One chat turn. Only `assistant` turns can carry a private reasoning trace,
 * making illegal states (such as a `user` or `system` message with reasoning)
 * unrepresentable. `atem` alone has a place for one: another chat protocol
 * refuses the conversation.
 */
export const LlmMessageType = VariantType({
    system: StringType,
    user: StringType,
    assistant: StructType({
        content: StringType,
        reasoning: OptionType(StringType),
    }),
    tool: StringType,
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
 * payload, made by fine-tuning on `east-py-llm` and loaded for inference on
 * both `east-c-llm` and `east-py-llm`.
 */
export const LlmModelBlobType = VariantType({
    llm_lora: BlobType,
});

// ============================================================================
// Inference Configuration & Responses (east-c-llm and east-py-llm)
// ============================================================================

/**
 * Explicit inference configuration — every sampling, context, threading,
 * adapter scaling, grammar, and device knob is actively honored.
 *
 * - `n_ctx` holds the prompt and `max_tokens` together. A conversation it does
 *   not hold is an error that gives its count, never cut; `0` sets no limit.
 * - `repeat_penalty` counts the last 64 tokens of the prompt and the answer
 *   together; `1.0` is none.
 * - `grammar_override` is a JSON Schema that the answer is held to in place of
 *   its type's own. `east-py-llm` refuses one with a keyword that it does not
 *   hold an answer to as it is written, such as `maximum` or `pattern`.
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
    reasoning_effort: OptionType(LlmReasoningEffortType),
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

/**
 * Response from unconstrained generation (`llm_generate` / `llm_generate_batch`).
 *
 * `finish_reason` is `"stop"` where the model ended its reply and `"length"`
 * where `max_tokens` did. A reply that ends inside its private reasoning is all
 * `reasoning`, and its `text` is empty.
 */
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
// Fine-Tuning Configuration & Telemetry (east-py-llm only)
// ============================================================================

/**
 * LoRA adapter architecture hyperparameters. Training that starts from an
 * adapter goes on at that adapter's rank, alpha, target modules and scaling: a
 * config that says otherwise is refused. `dropout` is of the run, and is drawn
 * from the config's `seed`.
 */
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
 * the final assistant turn during `LLM.sft`).
 *
 * `reasoning` is `none` for direct answers or `some({ effort, text })` when
 * training private reasoning traces, keeping effort and trace text strictly
 * coupled so mismatched states cannot be represented. `atem` alone has a place
 * for it: another chat protocol refuses the example.
 */
export function llmSftExampleType<T extends EastType>(T: T) {
    return StructType({
        id: StringType,
        messages: ArrayType(LlmMessageType),
        target: T,
        reasoning: OptionType(LlmReasoningType),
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
    reasoning_effort: OptionType(LlmReasoningEffortType),
    guided_decoding: BooleanType,
    grammar_override: OptionType(StringType),
    gradient_checkpointing: BooleanType,
    seed: IntegerType,
});

/**
 * Per-step training metric entry recorded by `llm_finetune_sft` and `llm_finetune_grpo`.
 *
 * A GRPO step's `mean_reward` is of replies made before it, by the weights that
 * the steps before left.
 */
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

/**
 * Return value of `llm_finetune_sft` and `llm_finetune_grpo`.
 *
 * `best_step` is how many steps the weights returned have taken. SFT returns
 * those of the least evaluation loss, and the last where nothing is evaluated.
 * GRPO scores the weights it starts from and those each step leaves, the last
 * step's by one more round of replies, and returns those of the best mean
 * reward, the later of two as good: `0` is the ones it started from.
 */
export const LlmTrainResultType = StructType({
    adapter: LlmModelBlobType,
    history: ArrayType(LlmTrainStepMetricType),
    best_step: IntegerType,
    total_tokens: IntegerType,
    wall_seconds: FloatType,
});

/** All LLM East types exposed under `LLM.Types`. */
export const LlmTypes = {
    DeviceType: NnDeviceType,
    ChatProtocolType: LlmChatProtocolType,
    ReasoningEffortType: LlmReasoningEffortType,
    ReasoningType: LlmReasoningType,
    MessageType: LlmMessageType,
    BaseModelRefType: LlmBaseModelRefType,
    ModelBlobType: LlmModelBlobType,
    InferConfigType: LlmInferConfigType,
    UsageType: LlmUsageType,
    TextResponseType: LlmTextResponseType,
    TypedResponseType: llmTypedResponseType,
    ModelInfoType: LlmModelInfoType,
    LoraConfigType: LlmLoraConfigType,
    SftExampleType: llmSftExampleType,
    SftConfigType: LlmSftConfigType,
    TypedCandidateType: llmTypedCandidateType,
    GrpoPromptType: llmGrpoPromptType,
    GrpoConfigType: LlmGrpoConfigType,
    TrainStepMetricType: LlmTrainStepMetricType,
    TrainResultType: LlmTrainResultType,
} as const;
