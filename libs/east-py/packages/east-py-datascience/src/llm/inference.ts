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
    type EastType,
} from "@elaraai/east";
import {
    LlmBaseModelRefType,
    LlmInferConfigType,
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
 * Generic batch schema-guided generation returning `Array<TypedResponse<T>>`.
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
