/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Shared cross-runner compliance suite for `LlmInference` (all 6 functions).
 * Exported to IR by `make -C libs/east-py test-export` and replayed identically
 * on BOTH `east-py-datascience` (`pytest`) and `east-c-datascience`
 * (`test_datascience_compliance`).
 */
import {
    ArrayType,
    BlobType,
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
import {
    LlmBaseModelRefType,
    LlmInferConfigType,
    LlmInference,
    LlmMessageType,
    LlmModelBlobType,
} from "@elaraai/east-py-datascience";
import * as ex from "./llm_inference.examples.js";

const FIXTURE = ex.tinyLlamaFixturePath();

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

describeEast("LLM Inference platform functions", (test) => {
    Assert.examples(test, {
        llmInfo: ex.llmInfo,
        llmGenerateAndScore: ex.llmGenerateAndScore,
        llmGenerateTyped: ex.llmGenerateTyped,
    });

    test("llm_generate_typed constrains East Variant + Struct + Integer schema strictly", ($) => {
        const model = $.const(ex.baseRef(FIXTURE), LlmBaseModelRefType);
        const msgs = $.const([
            { role: variant("user", null), content: "Decide accept or reject", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const(ex.cpuInferCfg(160n, 0.0), LlmInferConfigType);
        const res = $.const(LlmInference.generateTyped(VerdictType, model, none, msgs, cfg));

        $(Assert.equal(res.value.match({ some: () => true, none: () => false }), true));
        $(Assert.equal(res.parse_error.match({ some: () => false, none: () => true }), true));
        $(Assert.equal(res.parse_pointer.match({ some: () => false, none: () => true }), true));
        $(Assert.greater(res.raw_json.length(), 0n));
        $(Assert.greater(res.usage.prompt_tokens, 0n));
    });

    test("llm_generate_typed enforces 0x-prefixed East BlobType schema strictly", ($) => {
        const model = $.const(ex.baseRef(FIXTURE), LlmBaseModelRefType);
        const msgs = $.const([
            { role: variant("user", null), content: "Return hex payload", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const(ex.cpuInferCfg(96n, 0.0), LlmInferConfigType);
        const res = $.const(LlmInference.generateTyped(BlobEnvelopeType, model, none, msgs, cfg));

        $(Assert.equal(res.value.match({ some: () => true, none: () => false }), true));
        $(Assert.equal(res.parse_error.match({ some: () => false, none: () => true }), true));
    });

    test("llm_generate_typed allows struct fields with value declared before type", ($) => {
        const model = $.const(ex.baseRef(FIXTURE), LlmBaseModelRefType);
        const msgs = $.const([
            { role: variant("user", null), content: "Return value and type", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const(ex.cpuInferCfg(96n, 0.0), LlmInferConfigType);
        const res = $.const(LlmInference.generateTyped(ValueBeforeTypeStruct, model, none, msgs, cfg));

        $(Assert.equal(res.value.match({ some: () => true, none: () => false }), true));
        $(Assert.equal(res.parse_error.match({ some: () => false, none: () => true }), true));
    });

    test("llm_generate supports ATEM chat protocol with auto device fallback", ($) => {
        const model = $.const({
            id: "tiny-llama-atem",
            gguf_path: FIXTURE,
            sha256: none,
            chat_protocol: variant("atem", null),
        }, LlmBaseModelRefType);
        const msgs = $.const([
            { role: variant("system", null), content: "You answer concisely.", reasoning: none },
            { role: variant("user", null), content: "Hi", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const({
            ...ex.cpuInferCfg(12n, 0.0),
            device: variant("auto", null),
            reasoning_effort: variant("low", null),
        }, LlmInferConfigType);
        const res = $.const(LlmInference.generate(model, none, msgs, cfg));
        $(Assert.greater(res.usage.prompt_tokens, 0n));
        $(Assert.greater(res.usage.device_used.length(), 0n));
    });

    test("llm_generate rejects corrupt E3LLM001 adapter blobs", ($) => {
        const model = $.const(ex.baseRef(FIXTURE), LlmBaseModelRefType);
        const bad = $.const(variant("llm_lora", new Uint8Array([1, 2, 3, 4])), LlmModelBlobType);
        const msgs = $.const([
            { role: variant("user", null), content: "Hi", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const(ex.cpuInferCfg(4n, 0.0), LlmInferConfigType);
        const threw = $.let(false);
        $.try(($) => {
            $(LlmInference.generate(model, some(bad), msgs, cfg));
        }).catch(($, _err) => {
            $.assign(threw, true);
        });
        $(Assert.equal(threw, true));
    });
}, { exportOnly: true });
