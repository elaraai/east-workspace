/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `LlmInference` — cross-runner LLM inference & schema-guided typed decoding.
 *
 * Implemented identically by BOTH `east-c-datascience` (`libeast-c-llm.so`
 * backed by `llama.cpp` + `libllama-common` `json_schema_to_grammar`) and
 * `east-py-datascience`, with conditional CPU/CUDA dispatch (`NnDeviceType`)
 * and portable `E3LLM001` GGUF LoRA adapter loading.
 *
 * @module
 */

import {
    ArrayType,
    East,
    FloatType,
    OptionType,
    assertJsonForm,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
} from "@elaraai/east";
import {
    LlmBaseModelRefType,
    LlmInferConfigType,
    LlmInferenceTypes,
    LlmMessageType,
    LlmModelBlobType,
    LlmModelInfoType,
    LlmTextResponseType,
    llmTypedResponseType,
} from "./types.js";

/**
 * Inspect a GGUF base model's architecture metadata and available CPU/CUDA
 * backends on the current runner.
 */
export const llm_info = East.platform(
    "llm_info",
    [LlmBaseModelRefType],
    LlmModelInfoType,
);

/**
 * Generate an unconstrained text completion (with optional ATEM reasoning
 * channel separation and optional `E3LLM001` LoRA adapter).
 */
export const llm_generate = East.platform(
    "llm_generate",
    [LlmBaseModelRefType, OptionType(LlmModelBlobType), ArrayType(LlmMessageType), LlmInferConfigType],
    LlmTextResponseType,
);

/**
 * Generic schema-guided generation returning a strictly decoded `Option<T>`.
 */
export const llm_generate_typed = East.genericPlatform(
    "llm_generate_typed",
    ["T"],
    [LlmBaseModelRefType, OptionType(LlmModelBlobType), ArrayType(LlmMessageType), LlmInferConfigType],
    llmTypedResponseType("T" as unknown as EastType),
);

/**
 * Generate unconstrained completions for a batch of conversations.
 */
export const llm_generate_batch = East.platform(
    "llm_generate_batch",
    [
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(ArrayType(LlmMessageType)),
        LlmInferConfigType,
    ],
    ArrayType(LlmTextResponseType),
);

/**
 * Generic batch schema-guided generation returning `Array<LlmTypedResponse<T>>`.
 */
export const llm_generate_batch_typed = East.genericPlatform(
    "llm_generate_batch_typed",
    ["T"],
    [
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(ArrayType(LlmMessageType)),
        LlmInferConfigType,
    ],
    ArrayType(llmTypedResponseType("T" as unknown as EastType)),
);

/**
 * Compute teacher-forced per-token natural log-probabilities for a conversation.
 */
export const llm_score_logprobs = East.platform(
    "llm_score_logprobs",
    [LlmBaseModelRefType, OptionType(LlmModelBlobType), ArrayType(LlmMessageType), LlmInferConfigType],
    ArrayType(FloatType),
);

/**
 * Cross-runner LLM inference namespace implemented by both `east-c-datascience`
 * and `east-py-datascience`.
 */
export const LlmInference = {
    /** Inspect model metadata and available CPU/CUDA backends. */
    info: llm_info,

    /** Generate an unconstrained completion. */
    generate: llm_generate,

    /** Generate a schema-constrained completion strictly decoded into `Option<T>`. */
    generateTyped<T extends EastType>(
        type: T,
        model: SubtypeExprOrValue<typeof LlmBaseModelRefType>,
        adapter: SubtypeExprOrValue<ReturnType<typeof OptionType<typeof LlmModelBlobType>>>,
        messages: SubtypeExprOrValue<ReturnType<typeof ArrayType<typeof LlmMessageType>>>,
        config: SubtypeExprOrValue<typeof LlmInferConfigType>,
    ): ExprType<ReturnType<typeof llmTypedResponseType<T>>> {
        assertJsonForm(type, "LlmInference.generateTyped");
        const call = llm_generate_typed as unknown as (
            typeArgs: EastType[],
            ...args: unknown[]
        ) => unknown;
        return call([type], model, adapter, messages, config) as ExprType<
            ReturnType<typeof llmTypedResponseType<T>>
        >;
    },

    /** Generate unconstrained completions for a batch of conversations. */
    generateBatch: llm_generate_batch,

    /** Generate schema-constrained typed completions for a batch of conversations. */
    generateBatchTyped<T extends EastType>(
        type: T,
        model: SubtypeExprOrValue<typeof LlmBaseModelRefType>,
        adapter: SubtypeExprOrValue<ReturnType<typeof OptionType<typeof LlmModelBlobType>>>,
        batches: SubtypeExprOrValue<
            ReturnType<typeof ArrayType<ReturnType<typeof ArrayType<typeof LlmMessageType>>>>
        >,
        config: SubtypeExprOrValue<typeof LlmInferConfigType>,
    ): ExprType<ReturnType<typeof ArrayType<ReturnType<typeof llmTypedResponseType<T>>>>> {
        assertJsonForm(type, "LlmInference.generateBatchTyped");
        const call = llm_generate_batch_typed as unknown as (
            typeArgs: EastType[],
            ...args: unknown[]
        ) => unknown;
        return call([type], model, adapter, batches, config) as ExprType<
            ReturnType<typeof ArrayType<ReturnType<typeof llmTypedResponseType<T>>>>
        >;
    },

    /** Score teacher-forced per-token log-probabilities for a conversation. */
    scoreLogprobs: llm_score_logprobs,

    /** All `LlmInference` East types. */
    Types: LlmInferenceTypes,
} as const;
