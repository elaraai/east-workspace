/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * `LlmFinetuning` — PyTorch LoRA fine-tuning (SFT & GRPO) and `E3LLM001`
 * GGUF LoRA export, implemented by `east-py-datascience`.
 *
 * Adapters produced by `LlmFinetuning` are portable `E3LLM001` GGUF LoRA blobs
 * loaded identically by `LlmInference` on both `east-c-datascience` and
 * `east-py-datascience`.
 *
 * @module
 */

import {
    ArrayType,
    East,
    FloatType,
    FunctionType,
    OptionType,
    StringType,
    assertJsonForm,
    type EastType,
    type ExprType,
    type SubtypeExprOrValue,
} from "@elaraai/east";
import {
    LlmBaseModelRefType,
    LlmFinetuningTypes,
    LlmGrpoConfigType,
    LlmModelBlobType,
    LlmSftConfigType,
    LlmTrainResultType,
    llmGrpoPromptType,
    llmSftExampleType,
    llmTypedCandidateType,
} from "./types.js";

/**
 * Validate a portable `E3LLM001` LoRA adapter blob and re-pack it with an
 * updated default LoRA scaling multiplier.
 */
export const llm_export_gguf_lora = East.platform(
    "llm_export_gguf_lora",
    [LlmModelBlobType, FloatType],
    LlmModelBlobType,
);

/**
 * Generic supervised LoRA fine-tuning (SFT) over any East output type `T` with
 * a JSON form. Each example carries a typed `target: T` that is canonically
 * encoded as East JSON into the assistant turn, emitting a portable `E3LLM001`
 * GGUF LoRA blob.
 */
export const llm_finetune_sft = East.genericPlatform(
    "llm_finetune_sft",
    ["T"],
    [
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(llmSftExampleType("T" as unknown as EastType)),
        ArrayType(llmSftExampleType("T" as unknown as EastType)),
        LlmSftConfigType,
    ],
    LlmTrainResultType,
);

/**
 * Generic GRPO policy optimization over arbitrary East output type `T` and
 * verifier context type `C`: optionally constrains rollouts using
 * `jsonSchemaFor(T)` (or `grammar_override`), decodes every rollout strictly
 * via `JsonReader` into `LlmTypedCandidate<T>` (carrying either `some(T)` or
 * the exact `parse_error` / `parse_pointer`), and invokes the compiled East
 * `reward_fn(id, candidate, context) -> Float` in-process.
 */
export const llm_finetune_grpo = East.genericPlatform(
    "llm_finetune_grpo",
    ["T", "C"],
    [
        LlmBaseModelRefType,
        OptionType(LlmModelBlobType),
        ArrayType(llmGrpoPromptType("C" as unknown as EastType)),
        FunctionType(
            [StringType, llmTypedCandidateType("T" as unknown as EastType), "C" as unknown as EastType],
            FloatType,
        ),
        LlmGrpoConfigType,
    ],
    LlmTrainResultType,
);

/**
 * Python-only LLM fine-tuning namespace (`east-py-datascience`).
 */
export const LlmFinetuning = {
    /** Run supervised LoRA fine-tuning (SFT) over typed East `T` target values. */
    sft<T extends EastType>(
        outputType: T,
        model: SubtypeExprOrValue<typeof LlmBaseModelRefType>,
        initAdapter: SubtypeExprOrValue<ReturnType<typeof OptionType<typeof LlmModelBlobType>>>,
        train: SubtypeExprOrValue<ReturnType<typeof ArrayType<ReturnType<typeof llmSftExampleType<T>>>>>,
        evalExamples: SubtypeExprOrValue<ReturnType<typeof ArrayType<ReturnType<typeof llmSftExampleType<T>>>>>,
        config: SubtypeExprOrValue<typeof LlmSftConfigType>,
    ): ExprType<typeof LlmTrainResultType> {
        assertJsonForm(outputType, "LlmFinetuning.sft");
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
     * context type `C`, delivering `LlmTypedCandidate<T>` (with decoded
     * `Option<T>` and exact `parse_error` / `parse_pointer`) to `rewardFn`.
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
        assertJsonForm(outputType, "LlmFinetuning.grpo");
        const call = llm_finetune_grpo as unknown as (
            typeArgs: EastType[],
            ...args: unknown[]
        ) => unknown;
        return call([outputType, contextType], model, initAdapter, prompts, rewardFn, config) as ExprType<
            typeof LlmTrainResultType
        >;
    },

    /** Validate an `E3LLM001` LoRA adapter and update its default scale. */
    exportGgufLora: llm_export_gguf_lora,

    /** All `LlmFinetuning` East types. */
    Types: LlmFinetuningTypes,
} as const;
