/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import {
    ArrayType,
    BooleanType,
    East,
    IntegerType,
    StringType,
    StructType,
    type ValueTypeOf,
    example,
    none,
    some,
    variant,
} from "@elaraai/east";
import {
    LlmBaseModelRefType,
    LlmInferConfigType,
    LlmInference,
    LlmMessageType,
} from "@elaraai/east-py-datascience";

/** Portable filename of the deterministic tiny GGUF CI fixture (resolved via `EAST_LLM_MODEL_DIR`). */
export function tinyLlamaFixturePath(): string {
    return "tiny_llama.gguf";
}

export const TinyAnswerType = StructType({
    ok: BooleanType,
    score: IntegerType,
});

export function baseRef(ggufPath: string) {
    return {
        id: "tiny-llama-ci",
        gguf_path: ggufPath,
        sha256: none,
        chat_protocol: variant("chatml", null),
    };
}

export function cpuInferCfg(maxTokens: bigint, temperature = 0.0): ValueTypeOf<typeof LlmInferConfigType> {
    return {
        device: variant("cpu", null),
        n_gpu_layers: none,
        n_ctx: 256n,
        n_batch: 64n,
        n_threads: some(2n),
        max_tokens: maxTokens,
        temperature,
        top_p: 0.95,
        top_k: 40n,
        min_p: 0.0,
        repeat_penalty: 1.0,
        seed: 42n,
        reasoning_effort: variant("none", null),
        lora_scale: 1.0,
        stop: [] as string[],
        grammar_override: none,
    };
}

export const llmInfo = example({
    keywords: ["llm", "LlmInference", "llm_info", "gguf", "architecture", "backends", "cuda", "cpu"],
    description: "Inspect a GGUF model's architecture metadata and available CPU/CUDA backends with LlmInference.info",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LlmBaseModelRefType);
        const info = $.const(LlmInference.info(model));
        return info.architecture.equal("llama")
            .and(() => info.vocab_size.equal(264n))
            .and(() => info.context_length.equal(512n))
            .and(() => info.param_count.greater(0n))
            .and(() => info.active_backends.size().greater(0n));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});

export const llmGenerateAndScore = example({
    keywords: ["llm", "LlmInference", "llm_generate", "llm_generate_batch", "llm_score_logprobs"],
    description: "Generate completions (single and batch) and compute teacher-forced token log-probabilities with LlmInference",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LlmBaseModelRefType);
        const msgs = $.const([
            { role: variant("user", null), content: "Hello", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const(cpuInferCfg(8n, 0.0), LlmInferConfigType);

        const resp = $.const(LlmInference.generate(model, none, msgs, cfg));
        const batch = $.const(LlmInference.generateBatch(model, none, [msgs, msgs], cfg));
        const lps = $.const(LlmInference.scoreLogprobs(model, none, msgs, cfg));
        return resp.usage.prompt_tokens.greater(0n)
            .and(() => batch.size().equal(2n))
            .and(() => lps.size().greater(0n))
            .and(() => lps.get(0n).lessEqual(0.0));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});

export const llmGenerateTyped = example({
    keywords: ["llm", "LlmInference", "llm_generate_typed", "llm_generate_batch_typed", "json schema", "structured output"],
    description: "Constrain LLM output to an East StructType via LlmInference.generateTyped and LlmInference.generateBatchTyped",
    fn: East.function([StringType], BooleanType, ($, ggufPath) => {
        const model = $.const({
            id: "tiny-llama-ci",
            gguf_path: ggufPath,
            sha256: none,
            chat_protocol: variant("chatml", null),
        }, LlmBaseModelRefType);
        const msgs = $.const([
            { role: variant("user", null), content: "Return JSON", reasoning: none },
        ], ArrayType(LlmMessageType));
        const cfg = $.const(cpuInferCfg(64n, 0.0), LlmInferConfigType);

        const typed = $.const(LlmInference.generateTyped(TinyAnswerType, model, none, msgs, cfg));
        const batchTyped = $.const(LlmInference.generateBatchTyped(TinyAnswerType, model, none, [msgs], cfg));
        return typed.value.match({ some: () => true, none: () => false })
            .and(() => typed.parse_error.match({ some: () => false, none: () => true }))
            .and(() => batchTyped.size().equal(1n))
            .and(() => batchTyped.get(0n).value.match({ some: () => true, none: () => false }));
    }),
    inputs: [tinyLlamaFixturePath()],
    returns: true,
});
