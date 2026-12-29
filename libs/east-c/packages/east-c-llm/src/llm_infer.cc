/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Native llama.cpp inference, schema-guided typed decoding, and teacher-forced
 * log-probability scoring for libeast-c-llm.so. */
#include "llm_common.h"
#include "llm_internal.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <list>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace east_ds
{
namespace llm
{

namespace
{

/* ============================================================================
 * Model + LoRA LRU Cache
 * ============================================================================ */

struct CachedModel {
    std::string key;
    std::string path;
    int32_t n_gpu_layers = 0;
    struct llama_model *model = nullptr;
    std::list<std::pair<std::string, std::shared_ptr<struct llama_adapter_lora> > > lora_lru;

    ~CachedModel()
    {
        lora_lru.clear();
        if (model) llama_model_free(model);
    }
};

constexpr size_t MAX_CACHED_MODELS = 4;
constexpr size_t MAX_CACHED_LORAS = 16;
std::mutex g_cache_mu;
std::list<std::shared_ptr<CachedModel> > g_model_lru;

struct ResolvedDevice {
    int32_t n_gpu_layers = 0;
    std::string label;
};

ResolvedDevice resolve_infer_device(const std::string &device_tag, int32_t req_gpu_layers,
                                    bool has_gpu_layers, int32_t n_threads, const char *fn)
{
    BackendInventory inv = probe_llama_backends();
    bool can_cuda = inv.has_cuda && llama_supports_gpu_offload();
    bool can_gpu = inv.has_gpu && llama_supports_gpu_offload();
    int32_t eff_threads =
        n_threads > 0 ? n_threads
                      : static_cast<int32_t>(std::max(1u, std::thread::hardware_concurrency()));
    if (device_tag == "cuda") {
        if (!can_cuda) {
            throw Error(msg(
                fn, "device='cuda' requested, but no CUDA backend is available on this runner"));
        }
        return {has_gpu_layers ? req_gpu_layers : 999,
                inv.cuda_label.empty() ? "CUDA0" : inv.cuda_label};
    }
    if (device_tag == "auto" && can_gpu) {
        return {has_gpu_layers ? req_gpu_layers : 999,
                inv.gpu_label.empty() ? "GPU" : inv.gpu_label};
    }
    return {0, "cpu (" + std::to_string(eff_threads) + " threads)"};
}

std::shared_ptr<CachedModel> get_or_load_model(const std::string &path, int32_t n_gpu_layers,
                                               const char *fn)
{
    ensure_llama_initialized();
    std::string key = path + "#" + std::to_string(n_gpu_layers);
    std::lock_guard<std::mutex> lock(g_cache_mu);
    for (auto it = g_model_lru.begin(); it != g_model_lru.end(); ++it) {
        if ((*it)->key == key) {
            auto sp = *it;
            g_model_lru.splice(g_model_lru.begin(), g_model_lru, it);
            return sp;
        }
    }

    struct llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = n_gpu_layers;
    struct llama_model *m = llama_model_load_from_file(path.c_str(), mparams);
    if (!m) {
        throw Error(msg(fn, "llama_model_load_from_file failed for '" + path + "'"));
    }
    auto entry = std::make_shared<CachedModel>();
    entry->key = key;
    entry->path = path;
    entry->n_gpu_layers = n_gpu_layers;
    entry->model = m;
    g_model_lru.push_front(entry);
    while (g_model_lru.size() > MAX_CACHED_MODELS) {
        g_model_lru.pop_back();
    }
    return entry;
}

std::shared_ptr<struct llama_adapter_lora> get_or_load_lora(const std::shared_ptr<CachedModel> &cm,
                                                            const std::string &gguf_bytes,
                                                            const char *fn)
{
    std::string digest = sha256_hex_string(gguf_bytes);
    std::lock_guard<std::mutex> lock(g_cache_mu);
    for (auto it = cm->lora_lru.begin(); it != cm->lora_lru.end(); ++it) {
        if (it->first == digest) {
            auto sp = it->second;
            cm->lora_lru.splice(cm->lora_lru.begin(), cm->lora_lru, it);
            return sp;
        }
    }

    FILE *fp = std::tmpfile();
    if (!fp) throw Error(msg(fn, "tmpfile() failed while loading GGUF LoRA adapter"));
    size_t written = std::fwrite(gguf_bytes.data(), 1, gguf_bytes.size(), fp);
    if (written != gguf_bytes.size() || std::fflush(fp) != 0) {
        std::fclose(fp);
        throw Error(msg(fn, "failed to write GGUF LoRA buffer to temporary stream"));
    }
    std::rewind(fp);
    struct llama_adapter_lora *raw_adapter = llama_adapter_lora_init_from_file_ptr(cm->model, fp);
    std::fclose(fp);
    if (!raw_adapter) {
        throw Error(msg(fn, "llama_adapter_lora_init_from_file_ptr rejected GGUF LoRA adapter"));
    }
    std::shared_ptr<struct llama_adapter_lora> adapter(raw_adapter,
                                                       [](struct llama_adapter_lora *a) {
                                                           if (a) llama_adapter_lora_free(a);
                                                       });
    cm->lora_lru.emplace_front(std::move(digest), adapter);
    while (cm->lora_lru.size() > MAX_CACHED_LORAS) {
        cm->lora_lru.pop_back();
    }
    return adapter;
}

std::vector<llama_token> tokenize_piece(const struct llama_vocab *vocab, const std::string &text,
                                        bool add_bos, bool parse_special)
{
    if (text.empty()) {
        if (add_bos && llama_vocab_get_add_bos(vocab)) {
            llama_token bos = llama_vocab_bos(vocab);
            if (bos != LLAMA_TOKEN_NULL) return {bos};
        }
        return {};
    }
    int32_t cap = static_cast<int32_t>(text.size()) + 16;
    std::vector<llama_token> toks(static_cast<size_t>(cap));
    int32_t n = llama_tokenize(vocab, text.c_str(), static_cast<int32_t>(text.size()), toks.data(),
                               cap, add_bos, parse_special);
    if (n < 0) {
        cap = -n + 4;
        toks.resize(static_cast<size_t>(cap));
        n = llama_tokenize(vocab, text.c_str(), static_cast<int32_t>(text.size()), toks.data(), cap,
                           add_bos, parse_special);
    }
    if (n < 0) n = 0;
    toks.resize(static_cast<size_t>(n));
    return toks;
}

/* A text's tokens. Where parse_special is false none is a control token, whatever
 * the text spells: llama.cpp takes a few (`<|start|>` and `<|message|>` among
 * them) for ones a user defined, which it reads in any text, so a message could
 * open a turn of its own. The text goes to it cut inside each `<|name`, where
 * every BPE pre-tokenizer cuts it anyway: punctuation ends and letters start. */
std::vector<llama_token> tokenize_with_vocab(const struct llama_vocab *vocab,
                                             const std::string &text, bool add_bos,
                                             bool parse_special)
{
    if (parse_special) return tokenize_piece(vocab, text, add_bos, true);
    std::vector<llama_token> out;
    size_t from = 0;
    for (size_t at = text.find("<|"); at != std::string::npos; at = text.find("<|", at + 2)) {
        size_t cut = at + 2;
        if (cut >= text.size() || !std::isalpha(static_cast<unsigned char>(text[cut]))) continue;
        std::vector<llama_token> piece =
            tokenize_piece(vocab, text.substr(from, cut - from), add_bos && from == 0, false);
        out.insert(out.end(), piece.begin(), piece.end());
        from = cut;
    }
    std::vector<llama_token> last =
        tokenize_piece(vocab, text.substr(from), add_bos && from == 0, false);
    out.insert(out.end(), last.begin(), last.end());
    return out;
}

std::vector<llama_token> tokenize_segments(const struct llama_vocab *vocab,
                                           const std::vector<PromptSegment> &segments, bool add_bos)
{
    std::vector<llama_token> out;
    if (add_bos && llama_vocab_get_add_bos(vocab)) {
        llama_token bos = llama_vocab_bos(vocab);
        if (bos != LLAMA_TOKEN_NULL) out.push_back(bos);
    }
    for (const auto &seg : segments) {
        if (seg.text.empty()) continue;
        std::vector<llama_token> chunk =
            tokenize_with_vocab(vocab, seg.text, /*add_bos=*/false, seg.allow_special);
        out.insert(out.end(), chunk.begin(), chunk.end());
    }
    return out;
}

std::string token_to_piece(const struct llama_vocab *vocab, llama_token tok)
{
    char buf[256];
    int32_t n = llama_token_to_piece(vocab, tok, buf, sizeof(buf), 0, /*special=*/true);
    if (n >= 0) return std::string(buf, static_cast<size_t>(n));
    std::string out(static_cast<size_t>(-n), '\0');
    int32_t n2 = llama_token_to_piece(vocab, tok, out.data(), -n, 0, /*special=*/true);
    if (n2 < 0) return {};
    out.resize(static_cast<size_t>(n2));
    return out;
}

/* Literal-substring lazy grammar sampler: activates the wrapped GBNF grammar
 * sampler only after the exact trigger substring (e.g. "to=user<|message|>")
 * appears in generated output — immune to regex metacharacters like `|` and
 * free of std::regex backtracking overhead on long reasoning traces. */
struct LazyLiteralGrammarCtx {
    const struct llama_vocab *vocab = nullptr;
    struct llama_sampler *inner = nullptr;
    std::string trigger;
    std::string buf;
    bool active = false;
};

const char *lazy_lit_name(const struct llama_sampler *smpl)
{
    (void)smpl;
    return "east-lazy-literal-grammar";
}

void lazy_lit_apply(struct llama_sampler *smpl, llama_token_data_array *cur_p)
{
    auto *c = static_cast<LazyLiteralGrammarCtx *>(smpl->ctx);
    if (c && c->active && c->inner) {
        llama_sampler_apply(c->inner, cur_p);
    }
}

void lazy_lit_accept(struct llama_sampler *smpl, llama_token token)
{
    auto *c = static_cast<LazyLiteralGrammarCtx *>(smpl->ctx);
    if (!c || !c->inner) return;
    if (c->active) {
        llama_sampler_accept(c->inner, token);
        return;
    }
    c->buf += token_to_piece(c->vocab, token);
    size_t pos = c->buf.find(c->trigger);
    if (pos != std::string::npos) {
        c->active = true;
        size_t after = pos + c->trigger.size();
        if (after < c->buf.size()) {
            std::vector<llama_token> tail_toks = tokenize_with_vocab(
                c->vocab, c->buf.substr(after), /*add_bos=*/false, /*parse_special=*/false);
            for (llama_token t : tail_toks) {
                llama_sampler_accept(c->inner, t);
            }
        }
        c->buf.clear();
        c->buf.shrink_to_fit();
    } else if (c->buf.size() > c->trigger.size() * 4) {
        c->buf.erase(0, c->buf.size() - c->trigger.size());
    }
}

void lazy_lit_reset(struct llama_sampler *smpl)
{
    auto *c = static_cast<LazyLiteralGrammarCtx *>(smpl->ctx);
    if (!c) return;
    c->active = false;
    c->buf.clear();
    if (c->inner) llama_sampler_reset(c->inner);
}

void lazy_lit_free(struct llama_sampler *smpl)
{
    auto *c = static_cast<LazyLiteralGrammarCtx *>(smpl->ctx);
    if (!c) return;
    if (c->inner) llama_sampler_free(c->inner);
    delete c;
}

struct llama_sampler_i LAZY_LIT_GRAMMAR_IFACE = []() {
    struct llama_sampler_i iface = {};
    iface.name = lazy_lit_name;
    iface.accept = lazy_lit_accept;
    iface.apply = lazy_lit_apply;
    iface.reset = lazy_lit_reset;
    iface.free = lazy_lit_free;
    return iface;
}();

struct llama_sampler *make_lazy_literal_grammar_sampler(const struct llama_vocab *vocab,
                                                        const char *gbnf,
                                                        const std::string &trigger)
{
    struct llama_sampler *inner = llama_sampler_init_grammar(vocab, gbnf, "root");
    if (!inner) return nullptr;
    auto *ctx = new LazyLiteralGrammarCtx();
    ctx->vocab = vocab;
    ctx->inner = inner;
    ctx->trigger = trigger;
    struct llama_sampler *wrapped = llama_sampler_init(&LAZY_LIT_GRAMMAR_IFACE, ctx);
    if (!wrapped) {
        llama_sampler_free(inner);
        delete ctx;
        return nullptr;
    }
    return wrapped;
}

/* ============================================================================
 * Parsed Inference Config
 * ============================================================================ */

struct ParsedInferCfg {
    std::string device_tag;
    bool has_gpu_layers = false;
    int32_t n_gpu_layers = 0;
    int32_t n_ctx = 2048;
    int32_t n_batch = 512;
    int32_t n_threads = 0;
    int32_t max_tokens = 256;
    float temperature = 0.0f;
    float top_p = 0.95f;
    int32_t top_k = 40;
    float min_p = 0.0f;
    float repeat_penalty = 1.0f;
    uint32_t seed = 42;
    std::string reasoning_effort = "none";
    float lora_scale = 1.0f;
    std::vector<std::string> stop;
    std::optional<std::string> grammar_override;
};

ParsedInferCfg parse_infer_cfg(EastValue *cfg, const char *fn)
{
    ParsedInferCfg c;
    c.device_tag = case_of(field(cfg, "device", fn), fn);
    if (EastValue *ngl = some_value(field(cfg, "n_gpu_layers", fn), fn)) {
        c.has_gpu_layers = true;
        c.n_gpu_layers = static_cast<int32_t>(as_integer(ngl, fn));
    }
    c.n_ctx = static_cast<int32_t>(as_integer(field(cfg, "n_ctx", fn), fn));
    c.n_batch = static_cast<int32_t>(as_integer(field(cfg, "n_batch", fn), fn));
    if (EastValue *nt = some_value(field(cfg, "n_threads", fn), fn)) {
        c.n_threads = static_cast<int32_t>(as_integer(nt, fn));
    }
    c.max_tokens = static_cast<int32_t>(as_integer(field(cfg, "max_tokens", fn), fn));
    c.temperature = static_cast<float>(as_float(field(cfg, "temperature", fn), fn));
    c.top_p = static_cast<float>(as_float(field(cfg, "top_p", fn), fn));
    c.top_k = static_cast<int32_t>(as_integer(field(cfg, "top_k", fn), fn));
    c.min_p = static_cast<float>(as_float(field(cfg, "min_p", fn), fn));
    c.repeat_penalty = static_cast<float>(as_float(field(cfg, "repeat_penalty", fn), fn));
    c.seed = static_cast<uint32_t>(as_integer(field(cfg, "seed", fn), fn));
    if (EastValue *eff = some_value(field(cfg, "reasoning_effort", fn), fn)) {
        c.reasoning_effort = case_of(eff, fn);
    } else {
        c.reasoning_effort = "none";
    }
    c.lora_scale = static_cast<float>(as_float(field(cfg, "lora_scale", fn), fn));
    c.stop = strings(field(cfg, "stop", fn), fn);
    if (EastValue *gov = some_value(field(cfg, "grammar_override", fn), fn)) {
        std::string s(as_string(gov, fn));
        if (!s.empty()) c.grammar_override = std::move(s);
    }
    return c;
}

std::optional<E3LlmAdapter> parse_optional_adapter(EastValue *opt, EastValue *model_ref,
                                                   const char *fn)
{
    EastValue *inner = some_value(opt, fn);
    if (!inner) return std::nullopt;
    if (!is_case(inner, "llm_lora", fn)) {
        throw Error(msg(fn, "expected LlmModelBlob variant case 'llm_lora'"));
    }
    E3LlmAdapter adapter = decode_e3llm_blob(blob_bytes(payload(inner), fn), fn);
    validate_adapter_for_model(adapter, model_ref, fn);
    return adapter;
}

EastValue *build_usage(EastType *usage_type, int64_t prompt_toks, int64_t reasoning_toks,
                       int64_t completion_toks, double elapsed_sec, const std::string &device_used,
                       const char *fn)
{
    double latency_ms = elapsed_sec * 1000.0;
    double tps = elapsed_sec > 0.0 ? static_cast<double>(completion_toks) / elapsed_sec : 0.0;
    StructBuilder sb(usage_type, fn);
    sb.set("prompt_tokens", east_integer(prompt_toks));
    sb.set("reasoning_tokens", east_integer(reasoning_toks));
    sb.set("completion_tokens", east_integer(completion_toks));
    sb.set("latency_ms", east_float(latency_ms));
    sb.set("tokens_per_sec", east_float(tps));
    sb.set("device_used", string(device_used));
    return sb.build();
}

struct LlamaRolloutResult {
    std::vector<int32_t> prompt_ids;
    std::vector<int32_t> gen_ids;
    std::string raw_output;
    std::string finish_reason;
    std::string device_used;
};

LlamaRolloutResult
llama_generate_rollout(const std::shared_ptr<CachedModel> &cm, const std::string &device_label,
                       const std::string *gguf_lora_bytes, float lora_scale,
                       const std::vector<llama_token> &prompt_ids, int32_t max_tokens,
                       float temperature, float top_p, int32_t top_k, float min_p,
                       float repeat_penalty, uint32_t seed,
                       const std::vector<std::string> &stop_strings,
                       const std::string *gbnf_grammar, const std::string *lazy_trigger,
                       int32_t n_ctx, int32_t n_batch, int32_t n_threads, const char *fn);

struct GenerateCallResult {
    std::string answer;
    std::optional<std::string> reasoning;
    std::string raw_output;
    std::string finish_reason;
    int64_t prompt_tokens = 0;
    int64_t reasoning_tokens = 0;
    int64_t completion_tokens = 0;
    double elapsed_sec = 0.0;
    std::string device_used;
};

/* The prompt's tokens, refused where n_ctx does not hold them and max_tokens
 * more. */
std::vector<llama_token> encode_prompt(const std::shared_ptr<CachedModel> &cm,
                                       const std::vector<ChatMessage> &msgs,
                                       const std::string &protocol, const ParsedInferCfg &cfg,
                                       const char *fn, const std::string &what)
{
    check_reasoning(msgs, protocol, fn, what);
    const struct llama_vocab *vocab = llama_model_get_vocab(cm->model);
    std::vector<llama_token> ids = tokenize_segments(
        vocab,
        format_chat_segments(msgs, protocol, cfg.reasoning_effort, /*add_generation_prompt=*/true),
        /*add_bos=*/true);
    int64_t n = static_cast<int64_t>(ids.size());
    int64_t max_tokens = std::max<int32_t>(0, cfg.max_tokens);
    if (cfg.n_ctx > 0 && n + max_tokens > cfg.n_ctx) {
        throw Error(msg(fn, what + " is " + std::to_string(n) +
                                " tokens, which with max_tokens=" + std::to_string(max_tokens) +
                                " is over n_ctx=" + std::to_string(cfg.n_ctx) +
                                " (raise config.n_ctx, lower config.max_tokens or shorten the "
                                "conversation)"));
    }
    if (ids.empty()) {
        llama_token bos = llama_vocab_bos(vocab);
        ids.push_back(bos != LLAMA_TOKEN_NULL ? bos : 0);
    }
    return ids;
}

/* Every conversation's prompt, so that one too long is refused before any is
 * answered. */
std::vector<std::vector<llama_token> > encode_batch(const std::shared_ptr<CachedModel> &cm,
                                                    EastValue *batches, const std::string &protocol,
                                                    const ParsedInferCfg &cfg, const char *fn)
{
    size_t n = length(batches, fn);
    std::vector<std::vector<llama_token> > prompts;
    prompts.reserve(n);
    for (size_t i = 0; i < n; i++) {
        std::string what = n == 1 ? "the prompt" : "prompt " + std::to_string(i) + " of the batch";
        prompts.push_back(
            encode_prompt(cm, parse_messages(at(batches, i), fn), protocol, cfg, fn, what));
    }
    return prompts;
}

GenerateCallResult
run_one_conversation(const std::shared_ptr<CachedModel> &cm, const std::string &device_label,
                     const std::string &protocol, const std::optional<E3LlmAdapter> &adapter,
                     const std::vector<llama_token> &prompt_ids, const ParsedInferCfg &cfg,
                     const std::string *gbnf_grammar, const char *fn)
{
    auto t0 = now();
    bool reasons = opens_reasoning(protocol, cfg.reasoning_effort);

    std::vector<std::string> stops = cfg.stop;
    if (protocol == "atem") {
        if (std::find(stops.begin(), stops.end(), "<|eot|>") == stops.end())
            stops.emplace_back("<|eot|>");
    } else if (protocol == "chatml") {
        if (std::find(stops.begin(), stops.end(), "<|im_end|>") == stops.end())
            stops.emplace_back("<|im_end|>");
    } else if (protocol == "llama3") {
        if (std::find(stops.begin(), stops.end(), "<|eot_id|>") == stops.end())
            stops.emplace_back("<|eot_id|>");
    }

    std::string lazy_trig;
    const std::string *lazy_ptr = nullptr;
    if (gbnf_grammar && reasons) {
        lazy_trig = "to=user<|message|>";
        lazy_ptr = &lazy_trig;
    }

    const std::string *lora_bytes_ptr = adapter ? &adapter->gguf_lora_bytes : nullptr;
    float eff_scale =
        cfg.lora_scale * (adapter ? static_cast<float>(adapter->default_lora_scale) : 1.0f);

    LlamaRolloutResult rr = llama_generate_rollout(
        cm, device_label, lora_bytes_ptr, eff_scale, prompt_ids, cfg.max_tokens, cfg.temperature,
        cfg.top_p, cfg.top_k, cfg.min_p, cfg.repeat_penalty, cfg.seed, stops, gbnf_grammar,
        lazy_ptr, cfg.n_ctx, cfg.n_batch, cfg.n_threads, fn);

    double elapsed = std::max(1e-6, seconds_since(t0));
    auto [reas, ans] = split_atem_output(rr.raw_output, protocol, reasons);
    int64_t r_toks = 0;
    if (reas.has_value() && !reas->empty()) {
        const struct llama_vocab *vocab = llama_model_get_vocab(cm->model);
        r_toks = static_cast<int64_t>(
            tokenize_with_vocab(vocab, *reas, /*add_bos=*/false, /*parse_special=*/false).size());
    }

    GenerateCallResult out;
    out.answer = std::move(ans);
    out.reasoning = std::move(reas);
    out.raw_output = std::move(rr.raw_output);
    out.finish_reason = std::move(rr.finish_reason);
    out.prompt_tokens = static_cast<int64_t>(rr.prompt_ids.size());
    out.reasoning_tokens = r_toks;
    out.completion_tokens = static_cast<int64_t>(rr.gen_ids.size());
    out.elapsed_sec = elapsed;
    out.device_used = std::move(rr.device_used);
    return out;
}

std::string build_gbnf_for_type(EastType *target_type,
                                const std::optional<std::string> &override_json, const char *fn)
{
    if (override_json.has_value() && !override_json->empty()) {
        return compile_json_schema_to_gbnf(*override_json, fn);
    }
    char *err = nullptr;
    char *schema_cstr = east_json_schema_for(target_type, "2020-12", &err);
    if (!schema_cstr) {
        std::string em = err ? std::string(err) : "failed to build East JSON Schema";
        if (err) std::free(err);
        throw Error(msg(fn, em));
    }
    std::string schema_str(schema_cstr);
    std::free(schema_cstr);
    return compile_json_schema_to_gbnf(schema_str, fn);
}

EastValue *build_text_response(EastType *resp_type, const GenerateCallResult &r, const char *fn)
{
    EastType *reas_type = field_type(resp_type, "reasoning", fn);
    EastType *usage_type = field_type(resp_type, "usage", fn);
    StructBuilder sb(resp_type, fn);
    sb.set("text", string(r.answer));
    sb.set("reasoning", r.reasoning ? some(reas_type, string(*r.reasoning)) : none(reas_type));
    sb.set("raw_output", string(r.raw_output));
    sb.set("finish_reason", string(r.finish_reason));
    sb.set("usage", build_usage(usage_type, r.prompt_tokens, r.reasoning_tokens,
                                r.completion_tokens, r.elapsed_sec, r.device_used, fn));
    return sb.build();
}

EastValue *build_typed_response(EastType *resp_type, EastType *target_type,
                                const GenerateCallResult &r, const char *fn)
{
    StrictDecodeResult dec = decode_east_json_strict(target_type, r.answer);
    EastType *val_opt_type = field_type(resp_type, "value", fn);
    EastType *err_opt_type = field_type(resp_type, "parse_error", fn);
    EastType *ptr_opt_type = field_type(resp_type, "parse_pointer", fn);
    EastType *reas_opt_type = field_type(resp_type, "reasoning", fn);
    EastType *usage_type = field_type(resp_type, "usage", fn);

    StructBuilder sb(resp_type, fn);
    if (dec.ok && dec.value) {
        sb.set("value", some(val_opt_type, dec.value.release()));
        sb.set("parse_error", none(err_opt_type));
        sb.set("parse_pointer", none(ptr_opt_type));
    } else {
        sb.set("value", none(val_opt_type));
        sb.set(
            "parse_error",
            some(err_opt_type, string(dec.parse_error.empty() ? "parse error" : dec.parse_error)));
        sb.set("parse_pointer", some(ptr_opt_type, string(dec.parse_pointer)));
    }
    sb.set("raw_json", string(r.answer));
    sb.set("reasoning",
           r.reasoning ? some(reas_opt_type, string(*r.reasoning)) : none(reas_opt_type));
    sb.set("finish_reason", string(r.finish_reason));
    sb.set("usage", build_usage(usage_type, r.prompt_tokens, r.reasoning_tokens,
                                r.completion_tokens, r.elapsed_sec, r.device_used, fn));
    return sb.build();
}

/* ============================================================================
 * Concrete Platform Function Bodies
 * ============================================================================ */

EvalResult body_llm_info(EastValue **args, size_t num_args, EastType *output_type)
{
    const char *fn = "llm_info";
    if (num_args != 1) throw Error(msg(fn, "expected 1 argument"));
    std::string path = resolve_gguf_path(args[0], fn);
    std::string model_id(as_string(field(args[0], "id", fn), fn));

    ensure_llama_initialized();
    BackendInventory inv = probe_llama_backends();

    // Read static GGUF metadata directly without allocating full weight tensors
    struct gguf_init_params gp = {/*no_alloc=*/true, /*ctx=*/nullptr};
    struct gguf_context *gctx = gguf_init_from_file(path.c_str(), gp);
    if (!gctx) throw Error(msg(fn, "failed to open GGUF file: " + path));
    struct Guard {
        struct gguf_context *c;
        ~Guard()
        {
            if (c) gguf_free(c);
        }
    } guard{gctx};

    auto get_u64_kv = [&](const std::string &k, int64_t def) -> int64_t {
        int64_t idx = gguf_find_key(gctx, k.c_str());
        if (idx < 0) return def;
        switch (gguf_get_kv_type(gctx, idx)) {
        case GGUF_TYPE_UINT32:
            return static_cast<int64_t>(gguf_get_val_u32(gctx, idx));
        case GGUF_TYPE_INT32:
            return static_cast<int64_t>(gguf_get_val_i32(gctx, idx));
        case GGUF_TYPE_UINT64:
            return static_cast<int64_t>(gguf_get_val_u64(gctx, idx));
        case GGUF_TYPE_INT64:
            return gguf_get_val_i64(gctx, idx);
        default:
            return def;
        }
    };

    int64_t arch_k = gguf_find_key(gctx, "general.architecture");
    std::string arch = (arch_k >= 0 && gguf_get_kv_type(gctx, arch_k) == GGUF_TYPE_STRING)
                           ? gguf_get_val_str(gctx, arch_k)
                           : "llama";
    int64_t ctx_len =
        get_u64_kv(arch + ".context_length", get_u64_kv("llama.context_length", 2048));
    int64_t vocab_size = 0;
    int64_t tok_k = gguf_find_key(gctx, "tokenizer.ggml.tokens");
    if (tok_k >= 0 && gguf_get_kv_type(gctx, tok_k) == GGUF_TYPE_ARRAY) {
        vocab_size = static_cast<int64_t>(gguf_get_arr_n(gctx, tok_k));
    }
    int64_t param_count = 0;
    int64_t nt = gguf_get_n_tensors(gctx);
    for (int64_t i = 0; i < nt; i++) {
        const int64_t *ne = gguf_get_tensor_ne(gctx, i);
        int64_t n = 1;
        for (int d = 0; d < GGML_MAX_DIMS; d++) {
            if (ne[d] > 0) n *= ne[d];
        }
        param_count += n;
    }

    EastType *backends_type = field_type(output_type, "active_backends", fn);
    ValuePtr backends_arr(array(backends_type, fn, inv.names.size()));
    for (const auto &b : inv.names) {
        push(backends_arr.get(), string(b));
    }

    StructBuilder sb(output_type, fn);
    sb.set("id", string(model_id));
    sb.set("architecture", string(arch));
    sb.set("param_count", east_integer(param_count));
    sb.set("context_length", east_integer(ctx_len));
    sb.set("vocab_size", east_integer(vocab_size));
    sb.set("has_cuda", east_boolean(inv.has_cuda));
    sb.set("active_backends", backends_arr.release());
    return eval_ok(sb.build());
}

EvalResult body_llm_generate(EastValue **args, size_t num_args, EastType *output_type)
{
    const char *fn = "llm_generate";
    if (num_args != 4) throw Error(msg(fn, "expected 4 arguments"));
    std::string path = resolve_gguf_path(args[0], fn);
    std::string protocol = case_of(field(args[0], "chat_protocol", fn), fn);
    auto adapter = parse_optional_adapter(args[1], args[0], fn);
    auto msgs = parse_messages(args[2], fn);
    auto cfg = parse_infer_cfg(args[3], fn);

    std::string gbnf;
    const std::string *gbnf_ptr = nullptr;
    if (cfg.grammar_override.has_value()) {
        gbnf = compile_json_schema_to_gbnf(*cfg.grammar_override, fn);
        gbnf_ptr = &gbnf;
    }
    ResolvedDevice dev = resolve_infer_device(cfg.device_tag, cfg.n_gpu_layers, cfg.has_gpu_layers,
                                              cfg.n_threads, fn);
    auto cm = get_or_load_model(path, dev.n_gpu_layers, fn);
    auto prompt = encode_prompt(cm, msgs, protocol, cfg, fn, "the prompt");
    GenerateCallResult r =
        run_one_conversation(cm, dev.label, protocol, adapter, prompt, cfg, gbnf_ptr, fn);
    return eval_ok(build_text_response(output_type, r, fn));
}

EvalResult body_llm_generate_typed(EastValue **args, size_t num_args, EastType *output_type)
{
    const char *fn = "llm_generate_typed";
    if (num_args != 4) throw Error(msg(fn, "expected 4 arguments"));
    EastType *target_type = nullptr;
    size_t tp_count = 0;
    EastType **tps = east_platform_current_type_params(&tp_count);
    if (tps && tp_count >= 1 && tps[0]) {
        target_type = tps[0];
    } else {
        target_type = case_type(field_type(output_type, "value", fn), "some", fn);
    }

    std::string path = resolve_gguf_path(args[0], fn);
    std::string protocol = case_of(field(args[0], "chat_protocol", fn), fn);
    auto adapter = parse_optional_adapter(args[1], args[0], fn);
    auto msgs = parse_messages(args[2], fn);
    auto cfg = parse_infer_cfg(args[3], fn);

    std::string gbnf = build_gbnf_for_type(target_type, cfg.grammar_override, fn);
    ResolvedDevice dev = resolve_infer_device(cfg.device_tag, cfg.n_gpu_layers, cfg.has_gpu_layers,
                                              cfg.n_threads, fn);
    auto cm = get_or_load_model(path, dev.n_gpu_layers, fn);
    auto prompt = encode_prompt(cm, msgs, protocol, cfg, fn, "the prompt");
    GenerateCallResult r =
        run_one_conversation(cm, dev.label, protocol, adapter, prompt, cfg, &gbnf, fn);
    return eval_ok(build_typed_response(output_type, target_type, r, fn));
}

EvalResult body_llm_generate_batch(EastValue **args, size_t num_args, EastType *output_type)
{
    const char *fn = "llm_generate_batch";
    if (num_args != 4) throw Error(msg(fn, "expected 4 arguments"));
    std::string path = resolve_gguf_path(args[0], fn);
    std::string protocol = case_of(field(args[0], "chat_protocol", fn), fn);
    auto adapter = parse_optional_adapter(args[1], args[0], fn);
    auto cfg = parse_infer_cfg(args[3], fn);

    std::string gbnf;
    const std::string *gbnf_ptr = nullptr;
    if (cfg.grammar_override.has_value()) {
        gbnf = compile_json_schema_to_gbnf(*cfg.grammar_override, fn);
        gbnf_ptr = &gbnf;
    }

    size_t n = length(args[2], fn);
    EastType *elem_type = element_type(output_type, fn);
    ValuePtr out(array(output_type, fn, n));
    if (n == 0) return eval_ok(out.release());

    ResolvedDevice dev = resolve_infer_device(cfg.device_tag, cfg.n_gpu_layers, cfg.has_gpu_layers,
                                              cfg.n_threads, fn);
    auto cm = get_or_load_model(path, dev.n_gpu_layers, fn);
    for (const auto &prompt : encode_batch(cm, args[2], protocol, cfg, fn)) {
        GenerateCallResult r =
            run_one_conversation(cm, dev.label, protocol, adapter, prompt, cfg, gbnf_ptr, fn);
        push(out.get(), build_text_response(elem_type, r, fn));
    }
    return eval_ok(out.release());
}

EvalResult body_llm_generate_batch_typed(EastValue **args, size_t num_args, EastType *output_type)
{
    const char *fn = "llm_generate_batch_typed";
    if (num_args != 4) throw Error(msg(fn, "expected 4 arguments"));
    EastType *elem_type = element_type(output_type, fn);
    EastType *target_type = nullptr;
    size_t tp_count = 0;
    EastType **tps = east_platform_current_type_params(&tp_count);
    if (tps && tp_count >= 1 && tps[0]) {
        target_type = tps[0];
    } else {
        target_type = case_type(field_type(elem_type, "value", fn), "some", fn);
    }

    std::string path = resolve_gguf_path(args[0], fn);
    std::string protocol = case_of(field(args[0], "chat_protocol", fn), fn);
    auto adapter = parse_optional_adapter(args[1], args[0], fn);
    auto cfg = parse_infer_cfg(args[3], fn);
    std::string gbnf = build_gbnf_for_type(target_type, cfg.grammar_override, fn);

    size_t n = length(args[2], fn);
    ValuePtr out(array(output_type, fn, n));
    if (n == 0) return eval_ok(out.release());

    ResolvedDevice dev = resolve_infer_device(cfg.device_tag, cfg.n_gpu_layers, cfg.has_gpu_layers,
                                              cfg.n_threads, fn);
    auto cm = get_or_load_model(path, dev.n_gpu_layers, fn);
    for (const auto &prompt : encode_batch(cm, args[2], protocol, cfg, fn)) {
        GenerateCallResult r =
            run_one_conversation(cm, dev.label, protocol, adapter, prompt, cfg, &gbnf, fn);
        push(out.get(), build_typed_response(elem_type, target_type, r, fn));
    }
    return eval_ok(out.release());
}

EvalResult body_llm_score_logprobs(EastValue **args, size_t num_args, EastType *output_type)
{
    const char *fn = "llm_score_logprobs";
    if (num_args != 4) throw Error(msg(fn, "expected 4 arguments"));
    std::string path = resolve_gguf_path(args[0], fn);
    std::string protocol = case_of(field(args[0], "chat_protocol", fn), fn);
    auto adapter = parse_optional_adapter(args[1], args[0], fn);
    auto msgs = parse_messages(args[2], fn);
    auto cfg = parse_infer_cfg(args[3], fn);

    ResolvedDevice dev = resolve_infer_device(cfg.device_tag, cfg.n_gpu_layers, cfg.has_gpu_layers,
                                              cfg.n_threads, fn);
    auto cm = get_or_load_model(path, dev.n_gpu_layers, fn);
    const struct llama_vocab *vocab = llama_model_get_vocab(cm->model);

    check_reasoning(msgs, protocol, fn, "the conversation");
    std::vector<PromptSegment> prompt_segments =
        format_chat_segments(msgs, protocol, cfg.reasoning_effort, /*add_generation_prompt=*/false);
    std::vector<llama_token> ids = tokenize_segments(vocab, prompt_segments, /*add_bos=*/true);
    if (ids.size() < 2) {
        return eval_ok(array(output_type, fn, 0));
    }
    if (cfg.n_ctx > 0 && static_cast<int32_t>(ids.size()) > cfg.n_ctx) {
        throw Error(msg(fn, "the conversation is " + std::to_string(ids.size()) +
                                " tokens, over n_ctx=" + std::to_string(cfg.n_ctx) +
                                " (raise config.n_ctx or shorten the conversation)"));
    }

    int32_t n_batch = std::max<int32_t>(32, std::min<int32_t>(cfg.n_batch > 0 ? cfg.n_batch : 256,
                                                              static_cast<int32_t>(ids.size())));
    struct llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx =
        static_cast<uint32_t>(std::max<int32_t>(cfg.n_ctx, static_cast<int32_t>(ids.size()) + 16));
    cparams.n_batch = static_cast<uint32_t>(n_batch);
    cparams.n_ubatch = static_cast<uint32_t>(n_batch);
    cparams.n_outputs_max = static_cast<uint32_t>(n_batch);
    cparams.no_perf = true;
    int32_t threads = cfg.n_threads > 0
                          ? cfg.n_threads
                          : static_cast<int32_t>(std::max(1u, std::thread::hardware_concurrency()));
    cparams.n_threads = threads;
    cparams.n_threads_batch = threads;

    struct llama_context *ctx = llama_init_from_model(cm->model, cparams);
    if (!ctx) throw Error(msg(fn, "llama_init_from_model failed"));
    struct CtxGuard {
        struct llama_context *c;
        ~CtxGuard()
        {
            if (c) llama_free(c);
        }
    } ctx_guard{ctx};

    std::shared_ptr<struct llama_adapter_lora> lora_hold;
    if (adapter.has_value()) {
        lora_hold = get_or_load_lora(cm, adapter->gguf_lora_bytes, fn);
        struct llama_adapter_lora *la = lora_hold.get();
        float scale = cfg.lora_scale * static_cast<float>(adapter->default_lora_scale);
        if (llama_set_adapters_lora(ctx, &la, 1, &scale) != 0) {
            throw Error(msg(fn, "llama_set_adapters_lora failed"));
        }
    }

    int32_t n_vocab = llama_vocab_n_tokens(vocab);
    size_t total_eval = ids.size() - 1;
    ValuePtr out(array(output_type, fn, total_eval));

    struct llama_batch_ext *batch = llama_batch_ext_init(ctx);
    if (!batch) throw Error(msg(fn, "llama_batch_ext_init failed"));
    struct BatchGuard {
        struct llama_batch_ext *b;
        ~BatchGuard()
        {
            if (b) llama_batch_ext_free(b);
        }
    } b_guard{batch};

    size_t pos = 0;
    while (pos < total_eval) {
        size_t chunk = std::min<size_t>(static_cast<size_t>(n_batch), total_eval - pos);
        llama_batch_ext_clear(batch);
        for (size_t i = 0; i < chunk; i++) {
            int32_t bidx = llama_batch_ext_add_token(batch, 0, ids[pos + i]);
            llama_pos p = static_cast<llama_pos>(pos + i);
            llama_batch_ext_set_pos(batch, bidx, &p);
            llama_batch_ext_set_output_logits(batch, bidx, true);
        }
        int32_t rc = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
        if (rc != 0) {
            throw Error(msg(
                fn, "llama_process failed during logprob scoring (rc=" + std::to_string(rc) + ")"));
        }
        for (size_t i = 0; i < chunk; i++) {
            const float *logits = llama_get_logits_ith(ctx, static_cast<int32_t>(i));
            if (!logits) throw Error(msg(fn, "llama_get_logits_ith returned NULL"));
            llama_token target = ids[pos + i + 1];
            double max_v = -std::numeric_limits<double>::infinity();
            for (int32_t v = 0; v < n_vocab; v++) {
                if (static_cast<double>(logits[v]) > max_v) max_v = static_cast<double>(logits[v]);
            }
            double sum_exp = 0.0;
            for (int32_t v = 0; v < n_vocab; v++) {
                sum_exp += std::exp(static_cast<double>(logits[v]) - max_v);
            }
            double lse = max_v + std::log(sum_exp);
            double lp = static_cast<double>(logits[target]) - lse;
            push(out.get(), east_float(lp));
        }
        pos += chunk;
    }
    return eval_ok(out.release());
}

/* ============================================================================
 * Internal llama.cpp Rollout Helper
 * ============================================================================ */

LlamaRolloutResult
llama_generate_rollout(const std::shared_ptr<CachedModel> &cm, const std::string &device_label,
                       const std::string *gguf_lora_bytes, float lora_scale,
                       const std::vector<llama_token> &prompt_ids, int32_t max_tokens,
                       float temperature, float top_p, int32_t top_k, float min_p,
                       float repeat_penalty, uint32_t seed,
                       const std::vector<std::string> &stop_strings,
                       const std::string *gbnf_grammar, const std::string *lazy_trigger,
                       int32_t n_ctx, int32_t n_batch, int32_t n_threads, const char *fn)
{
    const struct llama_vocab *vocab = llama_model_get_vocab(cm->model);

    // n_ctx holds the prompt and max_tokens (encode_prompt); with none set, what they need
    int32_t eff_ctx =
        n_ctx > 0 ? n_ctx
                  : static_cast<int32_t>(prompt_ids.size()) + std::max<int32_t>(max_tokens, 1);
    int32_t eff_batch = std::max<int32_t>(32, n_batch > 0 ? n_batch : 256);
    int32_t eff_threads =
        n_threads > 0 ? n_threads
                      : static_cast<int32_t>(std::max(1u, std::thread::hardware_concurrency()));

    struct llama_context_params cparams = llama_context_default_params();
    cparams.n_ctx = static_cast<uint32_t>(eff_ctx);
    cparams.n_batch = static_cast<uint32_t>(eff_batch);
    cparams.n_ubatch = static_cast<uint32_t>(eff_batch);
    cparams.n_threads = eff_threads;
    cparams.n_threads_batch = eff_threads;
    cparams.no_perf = true;

    struct llama_context *ctx = llama_init_from_model(cm->model, cparams);
    if (!ctx) throw Error(msg(fn, "llama_init_from_model failed"));
    struct CtxGuard {
        struct llama_context *c;
        ~CtxGuard()
        {
            if (c) llama_free(c);
        }
    } ctx_guard{ctx};

    std::shared_ptr<struct llama_adapter_lora> lora_hold;
    if (gguf_lora_bytes && !gguf_lora_bytes->empty()) {
        lora_hold = get_or_load_lora(cm, *gguf_lora_bytes, fn);
        struct llama_adapter_lora *la = lora_hold.get();
        float sc = lora_scale;
        if (llama_set_adapters_lora(ctx, &la, 1, &sc) != 0) {
            throw Error(msg(fn, "llama_set_adapters_lora failed"));
        }
    }

    // Build sampler chain
    struct llama_sampler_chain_params sp = llama_sampler_chain_default_params();
    sp.no_perf = true;
    struct llama_sampler *chain = llama_sampler_chain_init(sp);
    struct SamplerGuard {
        struct llama_sampler *s;
        ~SamplerGuard()
        {
            if (s) llama_sampler_free(s);
        }
    } smpl_guard{chain};

    if (gbnf_grammar && !gbnf_grammar->empty()) {
        struct llama_sampler *gs = nullptr;
        if (lazy_trigger && !lazy_trigger->empty()) {
            gs = make_lazy_literal_grammar_sampler(vocab, gbnf_grammar->c_str(), *lazy_trigger);
        } else {
            gs = llama_sampler_init_grammar(vocab, gbnf_grammar->c_str(), "root");
        }
        if (!gs) throw Error(msg(fn, "llama_sampler_init_grammar failed to parse GBNF grammar"));
        llama_sampler_chain_add(chain, gs);
    }

    if (repeat_penalty != 1.0f) {
        // The last 64 tokens of the prompt and the answer together. The prompt's are this
        // sampler's alone: the grammar in the same chain reads the answer.
        constexpr int32_t PENALTY_LAST_N = 64;
        struct llama_sampler *penalties = llama_sampler_init_penalties(
            llama_vocab_n_tokens(vocab), PENALTY_LAST_N, repeat_penalty, 0.0f, 0.0f);
        size_t held = std::min<size_t>(prompt_ids.size(), PENALTY_LAST_N);
        for (size_t i = prompt_ids.size() - held; i < prompt_ids.size(); i++) {
            llama_sampler_accept(penalties, prompt_ids[i]);
        }
        llama_sampler_chain_add(chain, penalties);
    }
    if (temperature <= 0.0f) {
        llama_sampler_chain_add(chain, llama_sampler_init_greedy());
    } else {
        if (top_k > 0) llama_sampler_chain_add(chain, llama_sampler_init_top_k(top_k));
        if (top_p > 0.0f && top_p < 1.0f)
            llama_sampler_chain_add(chain, llama_sampler_init_top_p(top_p, 1));
        if (min_p > 0.0f) llama_sampler_chain_add(chain, llama_sampler_init_min_p(min_p, 1));
        llama_sampler_chain_add(chain, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(chain, llama_sampler_init_dist(seed));
    }

    struct llama_batch_ext *batch = llama_batch_ext_init(ctx);
    if (!batch) throw Error(msg(fn, "llama_batch_ext_init failed"));
    struct BatchGuard {
        struct llama_batch_ext *b;
        ~BatchGuard()
        {
            if (b) llama_batch_ext_free(b);
        }
    } b_guard{batch};

    // Prefill prompt in chunks of eff_batch
    size_t n_prompt = prompt_ids.size();
    for (size_t pos = 0; pos < n_prompt;) {
        size_t chunk = std::min<size_t>(static_cast<size_t>(eff_batch), n_prompt - pos);
        llama_batch_ext_clear(batch);
        for (size_t i = 0; i < chunk; i++) {
            int32_t bidx = llama_batch_ext_add_token(batch, 0, prompt_ids[pos + i]);
            llama_pos p = static_cast<llama_pos>(pos + i);
            llama_batch_ext_set_pos(batch, bidx, &p);
            bool is_last = (pos + i + 1 == n_prompt);
            llama_batch_ext_set_output_logits(batch, bidx, is_last);
        }
        int32_t rc = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
        if (rc != 0) {
            throw Error(
                msg(fn, "llama_process failed during prefill (rc=" + std::to_string(rc) + ")"));
        }
        pos += chunk;
    }

    LlamaRolloutResult res;
    res.prompt_ids.assign(prompt_ids.begin(), prompt_ids.end());
    res.finish_reason = "length";
    res.device_used = device_label;

    llama_pos cur_pos = static_cast<llama_pos>(n_prompt);
    for (int32_t step = 0; step < max_tokens; step++) {
        llama_token tok = llama_sampler_sample(chain, ctx, -1);
        if (llama_vocab_is_eog(vocab, tok)) {
            res.finish_reason = "stop";
            break;
        }
        res.gen_ids.push_back(static_cast<int32_t>(tok));
        res.raw_output += token_to_piece(vocab, tok);

        bool hit_stop = false;
        for (const auto &st : stop_strings) {
            if (!st.empty()) {
                size_t sp_pos = res.raw_output.find(st);
                if (sp_pos != std::string::npos) {
                    res.raw_output.resize(sp_pos);
                    res.finish_reason = "stop";
                    hit_stop = true;
                    break;
                }
            }
        }
        if (hit_stop) break;

        llama_batch_ext_clear(batch);
        int32_t bidx = llama_batch_ext_add_token(batch, 0, tok);
        llama_batch_ext_set_pos(batch, bidx, &cur_pos);
        llama_batch_ext_set_output_logits(batch, bidx, true);
        int32_t rc = llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch);
        if (rc != 0) {
            throw Error(
                msg(fn, "llama_process failed during decode (rc=" + std::to_string(rc) + ")"));
        }
        cur_pos++;
    }
    res.raw_output = sanitize_utf8_drop_incomplete_tail(res.raw_output);
    return res;
}

} // namespace

/* ============================================================================
 * Exported Platform Wrappers
 * ============================================================================ */

EvalResult llm_info_impl(EastValue **args, size_t num_args, EastType **input_types,
                         size_t num_input_types, EastType *output_type)
{
    return platform_call<body_llm_info>(args, num_args, input_types, num_input_types, output_type);
}

EvalResult llm_generate_impl(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type)
{
    return platform_call<body_llm_generate>(args, num_args, input_types, num_input_types,
                                            output_type);
}

EvalResult llm_generate_typed_impl(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    return platform_call<body_llm_generate_typed>(args, num_args, input_types, num_input_types,
                                                  output_type);
}

EvalResult llm_generate_batch_impl(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    return platform_call<body_llm_generate_batch>(args, num_args, input_types, num_input_types,
                                                  output_type);
}

EvalResult llm_generate_batch_typed_impl(EastValue **args, size_t num_args, EastType **input_types,
                                         size_t num_input_types, EastType *output_type)
{
    return platform_call<body_llm_generate_batch_typed>(args, num_args, input_types,
                                                        num_input_types, output_type);
}

EvalResult llm_score_logprobs_impl(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    return platform_call<body_llm_score_logprobs>(args, num_args, input_types, num_input_types,
                                                  output_type);
}

const char *llm_backend_state_cstr(void)
{
    static std::string s;
    if (s.empty()) {
        BackendInventory inv = probe_llama_backends();
        for (size_t i = 0; i < inv.names.size(); i++) {
            if (i > 0) s += ", ";
            s += inv.names[i];
        }
    }
    return s.c_str();
}

} // namespace llm
} // namespace east_ds
