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
    type EastType,
} from "@elaraai/east";
import {
    LlmBaseModelRefType,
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
 * via `JsonReader` into `TypedCandidate<T>` (carrying either `some(T)` or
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
