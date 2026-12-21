/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import {
    ArrayType,
    BooleanType,
    East,
    FloatType,
    IntegerType,
    StringType,
    StructType,
    example,
    none,
    some,
    variant,
} from "@elaraai/east";
import {
    LlmBaseModelRefType,
    LlmFinetuning,
    LlmGrpoConfigType,
    LlmInferConfigType,
    LlmInference,
    LlmMessageType,
    LlmSftConfigType,
    llmGrpoPromptType,
    llmSftExampleType,
    llmTypedCandidateType,
} from "@elaraai/east-py-datascience";
import { cpuInferCfg, tinyLlamaFixturePath } from "./llm_inference.examples.js";

const StatusAnswerType = StructType({
    ok: BooleanType,
    score: IntegerType,
});

const GrpoContextType = StructType({
    expected_ok: BooleanType,
    min_score: IntegerType,
});

export const llmFinetuneSftAndExport = example({
    keywords: ["llm", "LlmFinetuning", "llm_finetune_sft", "llm_export_gguf_lora", "lora", "fine-tune", "E3LLM001"],
    description: "Fine-tune a LoRA adapter over typed East outputs with LlmFinetuning.sft, re-scale with LlmFinetuning.exportGgufLora, and run typed inference",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LlmBaseModelRefType);

        const train = $.const([
            {
                id: "sft-1",
                messages: [
                    { role: variant("user", null), content: "Status?", reasoning: none },
                ],
                target: { ok: true, score: 7n },
                reasoning: none,
                reasoning_effort: variant("none", null),
                weight: 1.0,
            },
        ], ArrayType(llmSftExampleType(StatusAnswerType)));

        const sftCfg = $.const({
            device: variant("cpu", null),
            lora: {
                rank: 4n,
                alpha: 8.0,
                dropout: 0.0,
                target_modules: ["q_proj", "v_proj"],
                use_rslora: false,
            },
            max_seq_len: 128n,
            epochs: 2n,
            micro_batch_size: 1n,
            grad_accum_steps: 1n,
            learning_rate: 1e-2,
            min_learning_rate: 1e-3,
            warmup_ratio: 0.0,
            weight_decay: 0.0,
            max_grad_norm: 1.0,
            assistant_only_loss: true,
            gradient_checkpointing: false,
            eval_every_steps: some(1n),
            seed: 7n,
        }, LlmSftConfigType);

        const trained = $.const(LlmFinetuning.sft(StatusAnswerType, model, none, train, train, sftCfg));
        const exported = $.const(LlmFinetuning.exportGgufLora(trained.adapter, 0.75));
        const inferCfg = $.const(cpuInferCfg(32n, 0.0), LlmInferConfigType);
        const msgs = $.const([
            { role: variant("user", null), content: "Status?", reasoning: none },
        ], ArrayType(LlmMessageType));
        const resp = $.const(LlmInference.generateTyped(StatusAnswerType, model, some(exported), msgs, inferCfg));

        return trained.history.size().equal(2n)
            .and(() => trained.total_tokens.greater(0n))
            .and(() => resp.usage.prompt_tokens.greater(0n));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});

export const llmFinetuneGrpo = example({
    keywords: ["llm", "LlmFinetuning", "llm_finetune_grpo", "grpo", "rlvr", "reward", "lora", "typed"],
    description: "Run generic typed GRPO policy optimization with an in-process compiled East reward closure via LlmFinetuning.grpo",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LlmBaseModelRefType);

        const prompts = $.const([
            {
                id: "grpo-1",
                messages: [
                    { role: variant("user", null), content: "Emit status", reasoning: none },
                ],
                reasoning_effort: variant("none", null),
                context: { expected_ok: true, min_score: 0n },
            },
        ], ArrayType(llmGrpoPromptType(GrpoContextType)));

        const rewardFn = East.function(
            [StringType, llmTypedCandidateType(StatusAnswerType), GrpoContextType],
            FloatType,
            ($, _id, cand, ctx) =>
                cand.value.match({
                    some: ($, ans) =>
                        East.equal(ans.ok, ctx.expected_ok)
                            .and(() => ans.score.greaterEqual(ctx.min_score))
                            .ifElse(() => 1.0, () => 0.25),
                    none: () => 0.0,
                }),
        );

        const grpoCfg = $.const({
            device: variant("cpu", null),
            lora: {
                rank: 4n,
                alpha: 8.0,
                dropout: 0.0,
                target_modules: ["q_proj", "v_proj"],
                use_rslora: false,
            },
            max_prompt_len: 64n,
            max_completion_len: 32n,
            group_size: 2n,
            num_steps: 2n,
            prompts_per_step: 1n,
            learning_rate: 5e-3,
            min_learning_rate: 5e-4,
            warmup_ratio: 0.0,
            weight_decay: 0.0,
            max_grad_norm: 1.0,
            kl_beta: 0.04,
            clip_eps: 0.2,
            temperature: 0.8,
            top_p: 0.95,
            guided_decoding: true,
            grammar_override: none,
            gradient_checkpointing: false,
            seed: 11n,
        }, LlmGrpoConfigType);

        const result = $.const(LlmFinetuning.grpo(StatusAnswerType, GrpoContextType, model, none, prompts, rewardFn, grpoCfg));
        return result.history.size().equal(2n)
            .and(() => result.history.get(0n).mean_reward.match({ some: () => true, none: () => false }))
            .and(() => result.history.get(0n).kl.match({ some: () => true, none: () => false }));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});
