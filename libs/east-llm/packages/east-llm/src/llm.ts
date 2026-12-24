/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Unified {@link LLM} platform namespace:
 * - Inference (`info`, `generate`, `generateTyped`, `generateBatch`,
 *   `generateBatchTyped`, `scoreLogprobs`) — runs natively on both
 *   `east-c-llm` (`llama.cpp`) and `east-py-llm` (PyTorch).
 * - Fine-tuning (`sft`, `grpo`, `exportGgufLora`) — runs on
 *   `east-py-llm` and emits portable `E3LLM001` GGUF LoRA blobs.
 * - Types (`LLM.Types.*`) — canonical East types shared across inference,
 *   fine-tuning, records, and UIs.
 *
 * @module
 */

import {
    ArrayType,
    FloatType,
    FunctionType,
    OptionType,
    StringType,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
} from "@elaraai/east";
import { assertJsonDescribable } from "@elaraai/east/internal";
import {
    llm_generate,
    llm_generate_batch,
    llm_generate_batch_typed,
    llm_generate_typed,
    llm_info,
    llm_score_logprobs,
} from "./inference.js";
import {
    llm_export_gguf_lora,
    llm_finetune_grpo,
    llm_finetune_sft,
} from "./finetuning.js";
import {
    LlmBaseModelRefType,
    LlmGrpoConfigType,
    LlmInferConfigType,
    LlmMessageType,
    LlmModelBlobType,
    LlmSftConfigType,
    LlmTrainResultType,
    LlmTypes,
    llmGrpoPromptType,
    llmSftExampleType,
    llmTypedCandidateType,
    llmTypedResponseType,
} from "./types.js";

/**
 * Local LLM inference, schema-guided typed decoding, and LoRA fine-tuning
 * (SFT & GRPO) for East.
 */
export const LLM = {
    /** Inspect GGUF model metadata and available CPU/CUDA backends. */
    info: llm_info,

    /** Generate an unconstrained text completion. */
    generate: llm_generate,

    /** Generate a schema-constrained completion strictly decoded into `Option<T>`. */
    generateTyped<T extends EastType>(
        type: T,
        model: SubtypeExprOrValue<typeof LlmBaseModelRefType>,
        adapter: SubtypeExprOrValue<ReturnType<typeof OptionType<typeof LlmModelBlobType>>>,
        messages: SubtypeExprOrValue<ReturnType<typeof ArrayType<typeof LlmMessageType>>>,
        config: SubtypeExprOrValue<typeof LlmInferConfigType>,
    ): ExprType<ReturnType<typeof llmTypedResponseType<T>>> {
        assertJsonDescribable(type, "LLM.generateTyped");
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
        assertJsonDescribable(type, "LLM.generateBatchTyped");
        const call = llm_generate_batch_typed as unknown as (
            typeArgs: EastType[],
            ...args: unknown[]
        ) => unknown;
        return call([type], model, adapter, batches, config) as ExprType<
            ReturnType<typeof ArrayType<ReturnType<typeof llmTypedResponseType<T>>>>
        >;
    },

    /** Score teacher-forced per-token natural log-probabilities for a conversation. */
    scoreLogprobs: llm_score_logprobs,

    /** Run supervised LoRA fine-tuning (SFT) over typed East `T` target values (`east-py-llm`). */
    sft<T extends EastType>(
        outputType: T,
        model: SubtypeExprOrValue<typeof LlmBaseModelRefType>,
        initAdapter: SubtypeExprOrValue<ReturnType<typeof OptionType<typeof LlmModelBlobType>>>,
        train: SubtypeExprOrValue<ReturnType<typeof ArrayType<ReturnType<typeof llmSftExampleType<T>>>>>,
        evalExamples: SubtypeExprOrValue<ReturnType<typeof ArrayType<ReturnType<typeof llmSftExampleType<T>>>>>,
        config: SubtypeExprOrValue<typeof LlmSftConfigType>,
    ): ExprType<typeof LlmTrainResultType> {
        assertJsonDescribable(outputType, "LLM.sft");
        const call = llm_finetune_sft as unknown as (
            typeArgs: EastType[],
            ...args: unknown[]
        ) => unknown;
        return call([outputType], model, initAdapter, train, evalExamples, config) as ExprType<
            typeof LlmTrainResultType
        >;
    },

    /**
     * Run typed GRPO fine-tuning for any East output type `T` and prompt
     * context type `C`, delivering `TypedCandidate<T>` (with decoded
     * `Option<T>` and exact `parse_error` / `parse_pointer`) to `rewardFn`
     * (`east-py-llm`).
     */
    grpo<T extends EastType, C extends EastType>(
        outputType: T,
        contextType: C,
        model: SubtypeExprOrValue<typeof LlmBaseModelRefType>,
        initAdapter: SubtypeExprOrValue<ReturnType<typeof OptionType<typeof LlmModelBlobType>>>,
        prompts: SubtypeExprOrValue<ReturnType<typeof ArrayType<ReturnType<typeof llmGrpoPromptType<C>>>>>,
        rewardFn: SubtypeExprOrValue<
            ReturnType<typeof FunctionType<[typeof StringType, ReturnType<typeof llmTypedCandidateType<T>>, C], typeof FloatType>>
        >,
        config: SubtypeExprOrValue<typeof LlmGrpoConfigType>,
    ): ExprType<typeof LlmTrainResultType> {
        assertJsonDescribable(outputType, "LLM.grpo");
        const call = llm_finetune_grpo as unknown as (
            typeArgs: EastType[],
            ...args: unknown[]
        ) => unknown;
        return call([outputType, contextType], model, initAdapter, prompts, rewardFn, config) as ExprType<
            typeof LlmTrainResultType
        >;
    },

    /** Validate an `E3LLM001` LoRA adapter and update its default scale (`east-py-llm`). */
    exportGgufLora: llm_export_gguf_lora,

    /** All LLM East types. */
    Types: LlmTypes,
} as const;

export { LlmModelBlobType };
