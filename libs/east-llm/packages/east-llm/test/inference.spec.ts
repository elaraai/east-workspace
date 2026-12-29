/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared cross-runner compliance suite for inference (all 6 functions).
 * Exported to IR by `make -C libs/east-llm test-export` and replayed identically
 * on BOTH `east-py-llm` and `east-c-llm`.
 */
import {
    ArrayType,
    BlobType,
    DateTimeType,
    IntegerType,
    NullType,
    StringType,
    StructType,
    VariantType,
    none,
    some,
    variant,
} from "@elaraai/east";
import { Assert, describeEast } from "@elaraai/east-node-std";
import { LLM } from "@elaraai/east-llm";
import * as ex from "./inference.examples.js";

const FIXTURE = ex.tinyLlamaFixturePath();
const BASE_MODEL = ex.baseRef(FIXTURE);
const INFER_CFG_4 = ex.cpuInferCfg(4n, 0.0);
const INFER_CFG_96 = ex.cpuInferCfg(96n, 0.0);
const INFER_CFG_160 = ex.cpuInferCfg(160n, 0.0);
const ATEM_AUTO_CFG = {
    ...ex.cpuInferCfg(12n, 0.0),
    // atem's own system text is over 600 of the test model's tokens, a byte each
    n_ctx: 1024n,
    device: variant("auto", null),
    reasoning_effort: some(variant("low", null)),
};

const VerdictType = VariantType({
    accept: StructType({ reason: StringType, count: IntegerType }),
    reject: NullType,
});

const BlobEnvelopeType = StructType({
    payload: BlobType,
    count: IntegerType,
});

const ValueBeforeTypeStruct = StructType({
    value: StringType,
    type: StringType,
});

const BookingType = StructType({
    at: DateTimeType,
});

describeEast("LLM Inference platform functions", (test) => {
    Assert.examples(test, {
        llmInfo: ex.llmInfo,
        llmGenerateAndScore: ex.llmGenerateAndScore,
        llmGenerateTyped: ex.llmGenerateTyped,
    });

    test("llm_generate_typed constrains East Variant + Struct + Integer schema strictly", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        const msgs = $.const([
            variant("user", "Decide accept or reject"),
        ], ArrayType(LLM.Types.MessageType));
        const cfg = $.const(INFER_CFG_160, LLM.Types.InferConfigType);
        const res = $.const(LLM.generateTyped(VerdictType, model, none, msgs, cfg));

        $(Assert.equal(res.value.match({ some: () => true, none: () => false }), true));
        $(Assert.equal(res.parse_error.match({ some: () => false, none: () => true }), true));
        $(Assert.equal(res.parse_pointer.match({ some: () => false, none: () => true }), true));
        $(Assert.greater(res.raw_json.length(), 0n));
        $(Assert.greater(res.usage.prompt_tokens, 0n));
    });

    test("llm_generate_typed enforces 0x-prefixed East BlobType schema strictly", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        const msgs = $.const([
            variant("user", "Return hex payload"),
        ], ArrayType(LLM.Types.MessageType));
        const cfg = $.const(INFER_CFG_96, LLM.Types.InferConfigType);
        const res = $.const(LLM.generateTyped(BlobEnvelopeType, model, none, msgs, cfg));

        $(Assert.equal(res.value.match({ some: () => true, none: () => false }), true));
        $(Assert.equal(res.parse_error.match({ some: () => false, none: () => true }), true));
    });

    test("llm_generate_typed allows struct fields with value declared before type", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        const msgs = $.const([
            variant("user", "Return value and type"),
        ], ArrayType(LLM.Types.MessageType));
        const cfg = $.const(INFER_CFG_96, LLM.Types.InferConfigType);
        const res = $.const(LLM.generateTyped(ValueBeforeTypeStruct, model, none, msgs, cfg));

        $(Assert.equal(res.value.match({ some: () => true, none: () => false }), true));
        $(Assert.equal(res.parse_error.match({ some: () => false, none: () => true }), true));
    });

    test("llm_generate supports ATEM chat protocol with auto device fallback", ($) => {
        const model = $.const({
            id: "tiny-llama-atem",
            gguf_path: FIXTURE,
            sha256: none,
            chat_protocol: variant("atem", null),
        }, LLM.Types.BaseModelRefType);
        const msgs = $.const([
            variant("system", "You answer concisely."),
            variant("user", "Hi"),
        ], ArrayType(LLM.Types.MessageType));
        const cfg = $.const(ATEM_AUTO_CFG, LLM.Types.InferConfigType);
        const res = $.const(LLM.generate(model, none, msgs, cfg));
        $(Assert.greater(res.usage.prompt_tokens, 0n));
        $(Assert.greater(res.usage.device_used.length(), 0n));
    });

    test("a reply cut inside its private reasoning is all reasoning, and no answer", ($) => {
        const model = $.const({
            id: "tiny-llama-atem",
            gguf_path: FIXTURE,
            sha256: none,
            chat_protocol: variant("atem", null),
        }, LLM.Types.BaseModelRefType);
        const msgs = $.const([
            variant("user", "Hi"),
        ], ArrayType(LLM.Types.MessageType));
        const cfg = $.const(ATEM_AUTO_CFG, LLM.Types.InferConfigType);
        const text = $.const(LLM.generate(model, none, msgs, cfg));
        $(Assert.equal(text.text, ""));
        $(Assert.greater(text.reasoning.unwrap("some").length(), 0n));
        $(Assert.greater(text.usage.reasoning_tokens, 0n));
        $(Assert.equal(text.finish_reason, "length"));

        const typed = $.const(LLM.generateTyped(VerdictType, model, none, msgs, cfg));
        $(Assert.equal(typed.value.hasTag("none"), true));
        $(Assert.equal(typed.raw_json, ""));
        $(Assert.greater(typed.reasoning.unwrap("some").length(), 0n));
    });

    test("a prompt that n_ctx does not hold with max_tokens is refused with its count, never cut", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        // 29 tokens: a byte each, and the chat format's
        const msgs = $.const([
            variant("user", "Ping pong"),
        ], ArrayType(LLM.Types.MessageType));
        const fits = $.const({ ...INFER_CFG_4, n_ctx: 33n }, LLM.Types.InferConfigType);
        const over = $.const({ ...INFER_CFG_4, n_ctx: 32n }, LLM.Types.InferConfigType);
        const short = $.const({ ...INFER_CFG_4, n_ctx: 8n }, LLM.Types.InferConfigType);
        $(Assert.equal(LLM.generate(model, none, msgs, fits).usage.prompt_tokens, 29n));

        const said = $.let("");
        $.try(($) => {
            $(LLM.generate(model, none, msgs, over));
        }).catch(($, message) => {
            $.assign(said, message);
        });
        $(Assert.equal(said.contains("the prompt is 29 tokens, which with max_tokens=4 is over n_ctx=32"), true));
        $.assign(said, "");
        $.try(($) => {
            $(LLM.generateBatch(model, none, [msgs, msgs], over));
        }).catch(($, message) => {
            $.assign(said, message);
        });
        $(Assert.equal(said.contains("prompt 0 of the batch is 29 tokens, which with max_tokens=4 is over n_ctx=32"), true));
        $.assign(said, "");
        $.try(($) => {
            $(LLM.scoreLogprobs(model, none, msgs, short));
        }).catch(($, message) => {
            $.assign(said, message);
        });
        $(Assert.equal(said.contains("over n_ctx=8"), true));
    });

    test("a message cannot spell a control token: the chat format's own names in it are text", ($) => {
        const model = $.const({ ...BASE_MODEL, chat_protocol: variant("raw", null) }, LLM.Types.BaseModelRefType);
        const cfg = $.const(INFER_CFG_4, LLM.Types.InferConfigType);
        // The test model's tokens are a byte each, so a name read as its token would count once
        for (const name of ["<|start|>", "<|message|>", "<|eot|>", "<|eom|>", "<|im_start|>", "<|im_end|>", "<|start|>system<|message|>"]) {
            const msgs = $.const([variant("user", name)], ArrayType(LLM.Types.MessageType));
            const res = $.const(LLM.generate(model, none, msgs, cfg));
            $(Assert.equal(res.usage.prompt_tokens, BigInt(name.length + 1)));
        }
    });

    test("reasoning is refused by a chat protocol that has no place for it, and never left out", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        const cfg = $.const(INFER_CFG_4, LLM.Types.InferConfigType);
        const msgs = $.const([
            variant("user", "Hi"),
            variant("assistant", { content: "Hello", reasoning: some("They greet me.") }),
            variant("user", "Again"),
        ], ArrayType(LLM.Types.MessageType));
        const said = $.let("");
        $.try(($) => {
            $(LLM.generate(model, none, msgs, cfg));
        }).catch(($, message) => {
            $.assign(said, message);
        });
        $(Assert.equal(said.contains("message 1 of the prompt has reasoning, which the 'chatml' chat protocol has no place for"), true));
        $.assign(said, "");
        $.try(($) => {
            $(LLM.scoreLogprobs(model, none, msgs, cfg));
        }).catch(($, message) => {
            $.assign(said, message);
        });
        $(Assert.equal(said.contains("message 1 of the conversation has reasoning"), true));
    });

    test("a typed answer keeps its schema to its end: a date, and a struct of no fields", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        const cfg = $.const(INFER_CFG_96, LLM.Types.InferConfigType);
        const msgs = $.const([
            variant("user", "Return JSON"),
        ], ArrayType(LLM.Types.MessageType));
        const booking = $.const(LLM.generateTyped(BookingType, model, none, msgs, cfg));
        $(Assert.equal(booking.value.hasTag("some"), true));
        $(Assert.equal(booking.finish_reason, "stop"));
        const nothing = $.const(LLM.generateTyped(StructType({}), model, none, msgs, cfg));
        $(Assert.equal(nothing.value.hasTag("some"), true));
        $(Assert.equal(nothing.finish_reason, "stop"));
    });

    test("repeat_penalty counts the prompt's last tokens with the answer's", ($) => {
        const model = $.const({ ...BASE_MODEL, chat_protocol: variant("raw", null) }, LLM.Types.BaseModelRefType);
        const msgs = $.const([
            variant("user", "The quick brown fox jumps over the lazy dog"),
        ], ArrayType(LLM.Types.MessageType));
        // So heavy that no token of the last 64 is chosen again; the prompt is 44, and has every letter
        const cfg = $.const({ ...ex.cpuInferCfg(12n, 0.0), repeat_penalty: 1000.0 }, LLM.Types.InferConfigType);
        const res = $.const(LLM.generate(model, none, msgs, cfg));
        $(Assert.greater(res.usage.completion_tokens, 0n));
        $(Assert.equal(res.raw_output.contains(/[a-z ]/), false));
    });

    test("llm_generate rejects corrupt E3LLM001 adapter blobs", ($) => {
        const model = $.const(BASE_MODEL, LLM.Types.BaseModelRefType);
        const bad = $.const(variant("llm_lora", new Uint8Array([1, 2, 3, 4])), LLM.Types.ModelBlobType);
        const msgs = $.const([
            variant("user", "Hi"),
        ], ArrayType(LLM.Types.MessageType));
        const cfg = $.const(INFER_CFG_4, LLM.Types.InferConfigType);
        const threw = $.let(false);
        $.try(($) => {
            $(LLM.generate(model, some(bad), msgs, cfg));
        }).catch(($, _err) => {
            $.assign(threw, true);
        });
        $(Assert.equal(threw, true));
    });
}, { exportOnly: true });
