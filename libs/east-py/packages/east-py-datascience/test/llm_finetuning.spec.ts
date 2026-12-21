/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Compliance suite for `LlmFinetuning` (`east-py-datascience` only).
 * Exported to IR by `make -C libs/east-py test-export` and replayed on `pytest`.
 */
import {
    ArrayType,
    BooleanType,
    East,
    FloatType,
    IntegerType,
    StringType,
    StructType,
    none,
    some,
    variant,
} from "@elaraai/east";
import { Assert, describeEast } from "@elaraai/east-node-std";
import {
    LlmBaseModelRefType,
    LlmFinetuning,
    LlmGrpoConfigType,
    LlmInferConfigType,
    LlmInference,
    LlmMessageType,
    LlmModelBlobType,
    LlmSftConfigType,
    llmGrpoPromptType,
    llmSftExampleType,
    llmTypedCandidateType,
} from "@elaraai/east-py-datascience";
import * as infEx from "./llm_inference.examples.js";
import * as ftEx from "./llm_finetuning.examples.js";

const FIXTURE = infEx.tinyLlamaFixturePath();

const AnswerType = StructType({
    ok: BooleanType,
    score: IntegerType,
});

const FlagOnlyType = StructType({
    ok: BooleanType,
});

describeEast("LLM Finetuning platform functions", (test) => {
    Assert.examples(test, {
        llmFinetuneSftAndExport: ftEx.llmFinetuneSftAndExport,
        llmFinetuneGrpo: ftEx.llmFinetuneGrpo,
    });

    test("llm_finetune_sft reduces loss on typed East targets, supports gradient checkpointing, and warm-starts overlays", ($) => {
        const model = $.const(infEx.baseRef(FIXTURE), LlmBaseModelRefType);
        const train = $.const([
            {
                id: "s1",
                messages: [
                    { role: variant("user", null), content: "Q1", reasoning: none },
                ],
                target: { ok: true, score: 42n },
                reasoning: none,
                reasoning_effort: variant("none", null),
                weight: 1.0,
            },
            {
                id: "s2",
                messages: [
                    { role: variant("user", null), content: "Q2", reasoning: none },
                ],
                target: { ok: false, score: 0n },
                reasoning: none,
                reasoning_effort: variant("none", null),
                weight: 1.0,
            },
        ], ArrayType(llmSftExampleType(AnswerType)));

        const sftCfgVal = {
            device: variant("cpu", null),
            lora: {
                rank: 4n,
                alpha: 16.0,
                dropout: 0.0,
                target_modules: ["q_proj", "k_proj", "v_proj", "o_proj"],
                use_rslora: true,
            },
            max_seq_len: 128n,
            epochs: 4n,
            micro_batch_size: 2n,
            grad_accum_steps: 1n,
            learning_rate: 2e-2,
            min_learning_rate: 2e-3,
            warmup_ratio: 0.0,
            weight_decay: 0.0,
            max_grad_norm: 1.0,
            assistant_only_loss: true,
            gradient_checkpointing: true,
            eval_every_steps: some(2n),
            seed: 19n,
        };
        const sftCfg = $.const(sftCfgVal, LlmSftConfigType);

        const res = $.const(LlmFinetuning.sft(AnswerType, model, none, train, train, sftCfg));
        const nSteps = $.const(res.history.size());
        $(Assert.equal(nSteps, 4n));
        const firstLoss = $.const(res.history.get(0n).loss);
        const lastLoss = $.const(res.history.get(nSteps.subtract(1n)).loss);
        $(Assert.less(lastLoss, firstLoss));

        const scoreMsgs = $.const([
            { role: variant("user", null), content: "Q1", reasoning: none },
            { role: variant("assistant", null), content: '{"ok":true,"score":"42"}', reasoning: none },
        ], ArrayType(LlmMessageType));
        const inferCfg = $.const(infEx.cpuInferCfg(16n, 0.0), LlmInferConfigType);
        const baseLps = $.const(LlmInference.scoreLogprobs(model, none, scoreMsgs, inferCfg));
        const loraLps = $.const(LlmInference.scoreLogprobs(model, some(res.adapter), scoreMsgs, inferCfg));
        $(Assert.equal(baseLps.size(), loraLps.size()));
        $(Assert.greater(loraLps.sum(), baseLps.sum()));

        const overlayCfg = $.const({ ...sftCfgVal, epochs: 1n }, LlmSftConfigType);
        const overlay = $.const(LlmFinetuning.sft(AnswerType, model, some(res.adapter), train, [], overlayCfg));
        $(Assert.equal(overlay.history.size(), 1n));
    });

    test("llm_finetune_grpo delivers decoded Option<T> on guided rollouts and parse_error diagnostics on broken JSON", ($) => {
        const model = $.const(infEx.baseRef(FIXTURE), LlmBaseModelRefType);
        const prompts = $.const([
            {
                id: "p1",
                messages: [{ role: variant("user", null), content: "Return JSON", reasoning: none }],
                reasoning_effort: variant("none", null),
                context: true,
            },
        ], ArrayType(llmGrpoPromptType(BooleanType)));

        const guidedReward = East.function(
            [StringType, llmTypedCandidateType(FlagOnlyType), BooleanType],
            FloatType,
            ($, _id, cand, wantOk) =>
                cand.value.match({
                    some: ($, val) => East.equal(val.ok, wantOk).ifElse(() => 1.0, () => 0.4),
                    none: () => 0.0,
                }),
        );

        const guidedCfg = $.const({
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
            kl_beta: 0.02,
            clip_eps: 0.2,
            temperature: 0.7,
            top_p: 0.95,
            guided_decoding: true,
            grammar_override: none,
            gradient_checkpointing: true,
            seed: 23n,
        }, LlmGrpoConfigType);

        const res = $.const(LlmFinetuning.grpo(FlagOnlyType, BooleanType, model, none, prompts, guidedReward, guidedCfg));
        $(Assert.equal(res.history.size(), 2n));
        $(Assert.greater(res.total_tokens, 0n));
        const step0 = $.const(res.history.get(0n));
        $(Assert.equal(step0.mean_reward.match({ some: () => true, none: () => false }), true));
        $(Assert.greaterEqual(step0.mean_reward.unwrap("some", () => 0.0), 0.4));
        const kl0 = $.const(step0.kl.unwrap("some", () => -1.0));
        $(Assert.greaterEqual(kl0, 0.0));

        // Unconstrained rollout on random weights produces unparseable JSON -> reward_fn receives
        // `value: none` AND non-empty `parse_error` + `parse_pointer`!
        const errorDiagReward = East.function(
            [StringType, llmTypedCandidateType(FlagOnlyType), BooleanType],
            FloatType,
            ($, _id, cand, _wantOk) =>
                cand.value.match({
                    some: () => 1.0,
                    none: ($) =>
                        cand.parse_error.match({
                            some: ($, err) =>
                                err.length().greater(0n)
                                    .and(() => cand.parse_pointer.match({ some: () => true, none: () => false }))
                                    .ifElse(() => 0.25, () => 0.0),
                            none: () => 0.0,
                        }),
                }),
        );
        const unguidedCfg = $.const({
            device: variant("cpu", null),
            lora: {
                rank: 4n,
                alpha: 8.0,
                dropout: 0.0,
                target_modules: ["q_proj", "v_proj"],
                use_rslora: false,
            },
            max_prompt_len: 64n,
            max_completion_len: 8n,
            group_size: 2n,
            num_steps: 1n,
            prompts_per_step: 1n,
            learning_rate: 5e-3,
            min_learning_rate: 5e-4,
            warmup_ratio: 0.0,
            weight_decay: 0.0,
            max_grad_norm: 1.0,
            kl_beta: 0.02,
            clip_eps: 0.2,
            temperature: 0.8,
            top_p: 0.95,
            guided_decoding: false,
            grammar_override: none,
            gradient_checkpointing: false,
            seed: 29n,
        }, LlmGrpoConfigType);
        const resUnguided = $.const(LlmFinetuning.grpo(FlagOnlyType, BooleanType, model, none, prompts, errorDiagReward, unguidedCfg));
        $(Assert.equal(resUnguided.history.get(0n).mean_reward.unwrap("some", () => 0.0), 0.25));
    });

    test("llm_export_gguf_lora rejects corrupt E3LLM001 adapter blobs", ($) => {
        const bad = $.const(variant("llm_lora", new Uint8Array([1, 2, 3, 4])), LlmModelBlobType);
        const threw = $.let(false);
        $.try(($) => {
            $(LlmFinetuning.exportGgufLora(bad, 1.0));
        }).catch(($, _err) => {
            $.assign(threw, true);
        });
        $(Assert.equal(threw, true));
    });
}, { exportOnly: true });
