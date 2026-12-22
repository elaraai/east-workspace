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
import { LLM } from "@elaraai/east-py-datascience";
import { cpuInferCfg, tinyLlamaFixturePath } from "./llm_inference.examples.js";

const StatusAnswerType = StructType({
    ok: BooleanType,
    score: IntegerType,
});

const GrpoContextType = StructType({
    expected_ok: BooleanType,
    min_score: IntegerType,
});

const INFER_CFG_32 = cpuInferCfg(32n, 0.0);

export const llmFinetuneSftAndExport = example({
    keywords: ["llm", "LLM", "llm_finetune_sft", "llm_export_gguf_lora", "lora", "fine-tune", "E3LLM001"],
    description: "Fine-tune a LoRA adapter over typed East outputs with LLM.sft, re-scale with LLM.exportGgufLora, and run typed inference",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LLM.Types.BaseModelRefType);

        const train = $.const([
            {
                id: "sft-1",
                messages: [
                    variant("user", "Status?"),
                ],
                target: { ok: true, score: 7n },
                reasoning: none,
                weight: 1.0,
            },
        ], ArrayType(LLM.Types.SftExampleType(StatusAnswerType)));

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
        }, LLM.Types.SftConfigType);

        const trained = $.const(LLM.sft(StatusAnswerType, model, none, train, train, sftCfg));
        const exported = $.const(LLM.exportGgufLora(trained.adapter, 0.75));
        const inferCfg = $.const(INFER_CFG_32, LLM.Types.InferConfigType);
        const msgs = $.const([
            variant("user", "Status?"),
        ], ArrayType(LLM.Types.MessageType));
        const resp = $.const(LLM.generateTyped(StatusAnswerType, model, some(exported), msgs, inferCfg));

        return trained.history.size().equal(2n)
            .and(() => trained.total_tokens.greater(0n))
            .and(() => resp.usage.prompt_tokens.greater(0n));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});

export const llmFinetuneGrpo = example({
    keywords: ["llm", "LLM", "llm_finetune_grpo", "grpo", "rlvr", "reward", "lora", "typed"],
    description: "Run generic typed GRPO policy optimization with an in-process compiled East reward closure via LLM.grpo",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LLM.Types.BaseModelRefType);

        const prompts = $.const([
            {
                id: "grpo-1",
                messages: [
                    variant("user", "Emit status"),
                ],
                context: { expected_ok: true, min_score: 0n },
            },
        ], ArrayType(LLM.Types.GrpoPromptType(GrpoContextType)));

        const rewardFn = East.function(
            [StringType, LLM.Types.TypedCandidateType(StatusAnswerType), GrpoContextType],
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
            reasoning_effort: none,
            guided_decoding: true,
            grammar_override: none,
            gradient_checkpointing: false,
            seed: 11n,
        }, LLM.Types.GrpoConfigType);

        const result = $.const(LLM.grpo(StatusAnswerType, GrpoContextType, model, none, prompts, rewardFn, grpoCfg));
        return result.history.size().equal(2n)
            .and(() => result.history.get(0n).mean_reward.match({ some: () => true, none: () => false }))
            .and(() => result.history.get(0n).kl.match({ some: () => true, none: () => false }));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});
