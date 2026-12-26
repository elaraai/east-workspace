/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Shared C++17 utilities for libeast-c-llm:
 * - Canonical E3LLM001 portable LoRA adapter decoder (byte-identical to east-py)
 * - Chat protocol formatter (ATEM / ChatML / Llama3 / Raw) + ATEM channel splitter
 * - Model path resolver + SHA-256 verification
 * - Upstream libllama-common json_schema_to_grammar wrapper
 * - Strict East JsonReader decoding helper
 * - Dynamic llama.cpp / ggml backend bootstrap & device probing
 */
#ifndef EAST_LLM_COMMON_H
#define EAST_LLM_COMMON_H

/* east-c-datascience's: the blob codec and the value helpers the two share */
#include "blob_codec.h"
#include "value_util.h"

#include <east/json.h>

extern "C" {
#include <east/sha256.h>
}

#include <ggml-backend.h>
#include <ggml.h>
#include <gguf.h>
#include <json-schema-to-grammar.h>
#include <llama.h>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <list>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#ifndef _WIN32
#include <dlfcn.h>
#endif

namespace east_ds
{
namespace llm
{

/* ============================================================================
 * Canonical E3LLM001 Portable LoRA Adapter Decoder
 *
 * Byte-identical to `east_py_llm/_gguf.py`:
 *   magic("E3LLM001") | u32 version(1) | text base_model_id | text base_sha256
 *   | u8 chat_protocol(0=atem,1=chatml,2=llama3,3=raw) | f64 default_lora_scale
 *   | u32 lora_rank | f64 lora_alpha | bytes gguf_lora_bytes | text metadata_json
 * ============================================================================ */

static constexpr char E3LLM_MAGIC[8] = {'E', '3', 'L', 'L', 'M', '0', '0', '1'};
static constexpr uint32_t E3LLM_FORMAT_VERSION = 1;

struct E3LlmAdapter {
    std::string base_model_id;
    std::string base_sha256;
    std::string chat_protocol;
    double default_lora_scale = 1.0;
    uint32_t lora_rank = 0;
    double lora_alpha = 0.0;
    std::string gguf_lora_bytes;
    std::string metadata_json;
};

inline std::string protocol_from_code(uint8_t code, const char *fn)
{
    switch (code) {
    case 0:
        return "atem";
    case 1:
        return "chatml";
    case 2:
        return "llama3";
    case 3:
        return "raw";
    default:
        throw Error(msg(fn, "unsupported E3LLM001 chat_protocol code " + std::to_string(code)));
    }
}

inline E3LlmAdapter decode_e3llm_blob(std::string_view raw, const char *fn)
{
    BlobReader r(raw, E3LLM_MAGIC, fn);
    uint32_t ver = r.u32();
    if (ver != E3LLM_FORMAT_VERSION) {
        throw Error(msg(fn, "unsupported E3LLM001 format version " + std::to_string(ver)));
    }
    E3LlmAdapter out;
    out.base_model_id = r.string();
    out.base_sha256 = r.string();
    out.chat_protocol = protocol_from_code(r.u8(), fn);
    out.default_lora_scale = r.f64();
    out.lora_rank = r.u32();
    out.lora_alpha = r.f64();
    out.gguf_lora_bytes = std::string(r.bytes());
    out.metadata_json = r.string();
    r.finish();
    if (!std::isfinite(out.default_lora_scale)) {
        throw Error(msg(fn, "E3LLM001 default_lora_scale must be finite"));
    }
    if (out.lora_rank == 0 || !std::isfinite(out.lora_alpha)) {
        throw Error(msg(fn, "E3LLM001 lora_rank must be positive and lora_alpha must be finite"));
    }
    if (out.gguf_lora_bytes.size() < 24 ||
        std::memcmp(out.gguf_lora_bytes.data(), "GGUF", 4) != 0) {
        throw Error(msg(fn, "E3LLM001 envelope does not contain a valid GGUF LoRA payload"));
    }
    return out;
}

inline void validate_adapter_for_model(const E3LlmAdapter &adapter, EastValue *model_ref,
                                       const char *fn)
{
    if (adapter.base_sha256.empty()) return;
    if (EastValue *sha_v = some_value(field(model_ref, "sha256", fn), fn)) {
        std::string model_sha(as_string(sha_v, fn));
        if (!model_sha.empty()) {
            auto lower = [](std::string s) {
                std::transform(s.begin(), s.end(), s.begin(),
                               [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
                return s;
            };
            if (lower(adapter.base_sha256) != lower(model_sha)) {
                throw Error(msg(fn, "E3LLM001 adapter base_sha256 (" + adapter.base_sha256 +
                                        ") does not match model sha256 (" + model_sha + ")"));
            }
        }
    }
}

/* ============================================================================
 * Chat Protocol Formatting (ATEM / ChatML / Llama3 / Raw)
 * Byte-identical to `east_py_llm/_tokenizer.py`
 * ============================================================================ */

struct ChatMessage {
    std::string role;
    std::string content;
    std::optional<std::string> reasoning;
};

struct PromptSegment {
    std::string text;
    bool allow_special = false;
};

inline std::vector<ChatMessage> parse_messages(EastValue *arr, const char *fn)
{
    size_t n = length(arr, fn);
    std::vector<ChatMessage> out;
    out.reserve(n);
    for (size_t i = 0; i < n; i++) {
        EastValue *m = at(arr, i);
        ChatMessage cm;
        cm.role = case_of(m, fn);
        EastValue *p = payload(m);
        if (cm.role == "assistant") {
            cm.content = std::string(as_string(field(p, "content", fn), fn));
            if (EastValue *rv = some_value(field(p, "reasoning", fn), fn)) {
                cm.reasoning = std::string(as_string(rv, fn));
            }
        } else {
            cm.content = std::string(as_string(p, fn));
        }
        out.push_back(std::move(cm));
    }
    return out;
}

/* Refuses reasoning in a protocol that would leave it out: ATEM alone has a place
 * for it. */
inline void check_reasoning(const std::vector<ChatMessage> &messages, const std::string &protocol,
                            const char *fn, const std::string &what)
{
    if (protocol == "atem") return;
    for (size_t i = 0; i < messages.size(); i++) {
        if (messages[i].reasoning && !messages[i].reasoning->empty()) {
            throw Error(msg(fn, "message " + std::to_string(i) + " of " + what +
                                    " has reasoning, which the '" + protocol +
                                    "' chat protocol has no place for"));
        }
    }
}

inline std::vector<PromptSegment> format_chat_segments(const std::vector<ChatMessage> &messages,
                                                       const std::string &protocol,
                                                       const std::string &effort,
                                                       bool add_generation_prompt)
{
    std::vector<PromptSegment> segs;
    if (protocol == "raw") {
        /* A line to a message. An assistant's opens a segment, as it opens after a
         * prompt that is a text of its own. */
        std::string s;
        for (size_t i = 0; i < messages.size(); i++) {
            if (messages[i].role == "assistant" && !s.empty()) {
                segs.push_back({std::move(s), false});
                s.clear();
            }
            if (i > 0) s += "\n";
            s += messages[i].content;
        }
        if (!s.empty()) segs.push_back({std::move(s), false});
        return segs;
    }

    if (protocol == "atem") {
        std::string sys_text;
        std::vector<const ChatMessage *> rest;
        for (const auto &m : messages) {
            if (m.role == "system") {
                if (!m.content.empty()) {
                    if (!sys_text.empty()) sys_text += "\n\n";
                    sys_text += m.content;
                }
            } else {
                rest.push_back(&m);
            }
        }
        int strength = 8;
        if (effort == "medium")
            strength = 32;
        else if (effort == "high")
            strength = 256;
        else if (effort == "xhigh")
            strength = 512;

        std::string sys_block =
            "You are an open source large language model trained by Meta Superintelligence Labs\n\n"
            "Knowledge cutoff: 2026-02-28.";
        if (!sys_text.empty()) sys_block += "\n\n" + sys_text;
        sys_block +=
            "\n\nReasoning strength: " + std::to_string(strength) +
            ".\n\n"
            "Use the appropriate recipient for each message:\n\n"
            "- \"self\": private reasoning and tool planning.\n"
            "- \"commentary\": user-visible intermediate updates while the assistant will continue "
            "working, including messages sent to the user before or between tool calls.\n"
            "- \"user\": messages that end the assistant turn, such as a completed response or "
            "clarification question that waits for the user's reply; do not use for pre-tool "
            "updates or partial responses.\n\n"
            "# Valid recipients: \"self\", \"commentary\", \"user\".";

        segs.push_back({"<|start|>system<|message|>", true});
        segs.push_back({std::move(sys_block), false});
        segs.push_back({"<|eot|>", true});
        for (const ChatMessage *mp : rest) {
            if (mp->role == "user" || mp->role == "tool") {
                segs.push_back({"<|start|>" + mp->role + "<|message|>", true});
                if (!mp->content.empty()) segs.push_back({mp->content, false});
                segs.push_back({"<|eot|>", true});
            } else if (mp->role == "assistant") {
                if (mp->reasoning.has_value() && !mp->reasoning->empty()) {
                    segs.push_back({"<|start|>assistant to=self<|message|>", true});
                    segs.push_back({*mp->reasoning, false});
                    segs.push_back({"<|eom|>", true});
                }
                segs.push_back({"<|start|>assistant to=user<|message|>", true});
                if (!mp->content.empty()) segs.push_back({mp->content, false});
                segs.push_back({"<|eot|>", true});
            }
        }
        if (add_generation_prompt) {
            if (effort == "none") {
                segs.push_back({"<|start|>assistant to=user<|message|>", true});
            } else {
                segs.push_back({"<|start|>assistant to=self<|message|>", true});
            }
        }
        return segs;
    }

    if (protocol == "llama3") {
        for (const auto &m : messages) {
            segs.push_back({"<|start_header_id|>" + m.role + "<|end_header_id|>\n\n", true});
            if (!m.content.empty()) segs.push_back({m.content, false});
            segs.push_back({"<|eot_id|>", true});
        }
        if (add_generation_prompt) {
            segs.push_back({"<|start_header_id|>assistant<|end_header_id|>\n\n", true});
        }
        return segs;
    }

    if (protocol == "chatml") {
        for (const auto &m : messages) {
            segs.push_back({"<|im_start|>" + m.role + "\n", true});
            if (!m.content.empty()) segs.push_back({m.content, false});
            segs.push_back({"<|im_end|>\n", true});
        }
        if (add_generation_prompt) {
            segs.push_back({"<|im_start|>assistant\n", true});
        }
        return segs;
    }

    throw Error("unsupported chat protocol: '" + protocol + "'");
}

inline std::string format_chat_prompt(const std::vector<ChatMessage> &messages,
                                      const std::string &protocol, const std::string &effort,
                                      bool add_generation_prompt)
{
    std::string out;
    for (const auto &seg :
         format_chat_segments(messages, protocol, effort, add_generation_prompt)) {
        out += seg.text;
    }
    return out;
}

/* Drop an incomplete trailing UTF-8 sequence (e.g. cut mid-character by
 * max_tokens) and replace any malformed interior UTF-8 bytes with U+FFFD,
 * matching Python's `decode_utf8_drop_incomplete_tail`. */
inline std::string sanitize_utf8_drop_incomplete_tail(std::string_view raw)
{
    size_t len = raw.size();
    if (len > 0 && static_cast<unsigned char>(raw[len - 1]) >= 0x80) {
        size_t cont = 0;
        while (cont < 3 && cont < len) {
            unsigned char b = static_cast<unsigned char>(raw[len - 1 - cont]);
            if (b >= 0x80 && b <= 0xBF) {
                cont++;
            } else {
                break;
            }
        }
        if (cont < len) {
            size_t lead_idx = len - 1 - cont;
            unsigned char lead = static_cast<unsigned char>(raw[lead_idx]);
            size_t expected = 0;
            if (lead >= 0xC2 && lead <= 0xDF) {
                expected = 2;
            } else if (lead >= 0xE0 && lead <= 0xEF) {
                expected = 3;
            } else if (lead >= 0xF0 && lead <= 0xF4) {
                expected = 4;
            }
            if (expected > 0 && (len - lead_idx) < expected) {
                len = lead_idx;
            }
        }
    }

    std::string out;
    out.reserve(len);
    size_t i = 0;
    while (i < len) {
        unsigned char b0 = static_cast<unsigned char>(raw[i]);
        if (b0 < 0x80) {
            out.push_back(static_cast<char>(b0));
            i += 1;
            continue;
        }
        if (b0 >= 0xC2 && b0 <= 0xDF && i + 1 < len) {
            unsigned char b1 = static_cast<unsigned char>(raw[i + 1]);
            if (b1 >= 0x80 && b1 <= 0xBF) {
                out.append(raw.data() + i, 2);
                i += 2;
                continue;
            }
        } else if (b0 >= 0xE0 && b0 <= 0xEF && i + 2 < len) {
            unsigned char b1 = static_cast<unsigned char>(raw[i + 1]);
            unsigned char b2 = static_cast<unsigned char>(raw[i + 2]);
            bool b1_ok = (b0 == 0xE0)   ? (b1 >= 0xA0 && b1 <= 0xBF)
                         : (b0 == 0xED) ? (b1 >= 0x80 && b1 <= 0x9F)
                                        : (b1 >= 0x80 && b1 <= 0xBF);
            if (b1_ok && b2 >= 0x80 && b2 <= 0xBF) {
                out.append(raw.data() + i, 3);
                i += 3;
                continue;
            }
        } else if (b0 >= 0xF0 && b0 <= 0xF4 && i + 3 < len) {
            unsigned char b1 = static_cast<unsigned char>(raw[i + 1]);
            unsigned char b2 = static_cast<unsigned char>(raw[i + 2]);
            unsigned char b3 = static_cast<unsigned char>(raw[i + 3]);
            bool b1_ok = (b0 == 0xF0)   ? (b1 >= 0x90 && b1 <= 0xBF)
                         : (b0 == 0xF4) ? (b1 >= 0x80 && b1 <= 0x8F)
                                        : (b1 >= 0x80 && b1 <= 0xBF);
            if (b1_ok && b2 >= 0x80 && b2 <= 0xBF && b3 >= 0x80 && b3 <= 0xBF) {
                out.append(raw.data() + i, 4);
                i += 4;
                continue;
            }
        }
        out.append("\xEF\xBF\xBD", 3);
        i += 1;
    }
    return out;
}

/* Whether the generation prompt leaves the model in its private reasoning, not
 * its answer. */
inline bool opens_reasoning(const std::string &protocol, const std::string &effort)
{
    return protocol == "atem" && effort != "none";
}

/* A reply's private reasoning and its answer. One that ends before its answer
 * opens is all reasoning where the prompt opened it (opens_reasoning), and its
 * answer is empty. Byte-identical to east-py-llm's `split_atem_output`. */
inline std::pair<std::optional<std::string>, std::string>
split_atem_output(const std::string &raw, const std::string &protocol, bool reasoning_opened)
{
    auto strip_trailing = [](std::string s) {
        for (const char *mk : {"<|eot|>", "<|im_end|>", "<|eot_id|>"}) {
            size_t pos = s.find(mk);
            if (pos != std::string::npos) s = s.substr(0, pos);
        }
        return s;
    };
    if (protocol != "atem") {
        return {std::nullopt, strip_trailing(raw)};
    }
    const std::string user_mk = "to=user<|message|>";
    size_t pos = raw.find(user_mk);
    bool answered = pos != std::string::npos;
    if (!answered && !reasoning_opened) {
        return {std::nullopt, strip_trailing(raw)};
    }
    std::string reasoning = answered ? raw.substr(0, pos) : strip_trailing(raw);
    for (const char *tok :
         {"<|start|>assistant to=self<|message|>", "<|eom|>", "<|start|>assistant"}) {
        size_t idx = 0;
        size_t tlen = std::strlen(tok);
        while ((idx = reasoning.find(tok, idx)) != std::string::npos) {
            reasoning.erase(idx, tlen);
        }
    }
    size_t a = reasoning.find_first_not_of(" \t\r\n");
    size_t b = reasoning.find_last_not_of(" \t\r\n");
    std::optional<std::string> r_opt =
        (a == std::string::npos) ? std::nullopt
                                 : std::optional<std::string>(reasoning.substr(a, b - a + 1));
    std::string answer = answered ? strip_trailing(raw.substr(pos + user_mk.size())) : "";
    return {r_opt, answer};
}

/* ============================================================================
 * Model Path Resolution + SHA-256 Verification
 * ============================================================================ */

inline std::string sha256_hex_string(std::string_view data)
{
    char hex[EAST_SHA256_HEX_SIZE];
    east_sha256_hex(reinterpret_cast<const uint8_t *>(data.data()), data.size(), hex);
    return std::string(hex);
}

inline std::string sha256_hex_file(const std::filesystem::path &p, const char *fn)
{
    std::ifstream in(p, std::ios::binary);
    if (!in) throw Error(msg(fn, "cannot open file for SHA-256 verification: " + p.string()));
    EastSha256 ctx;
    east_sha256_init(&ctx);
    std::vector<char> buf(1 << 20);
    while (in.read(buf.data(), static_cast<std::streamsize>(buf.size())) || in.gcount() > 0) {
        east_sha256_update(&ctx, reinterpret_cast<const uint8_t *>(buf.data()),
                           static_cast<size_t>(in.gcount()));
    }
    uint8_t digest[EAST_SHA256_DIGEST_SIZE];
    east_sha256_final(&ctx, digest);
    static const char HEX[] = "0123456789abcdef";
    std::string out(64, '0');
    for (size_t i = 0; i < EAST_SHA256_DIGEST_SIZE; i++) {
        out[2 * i] = HEX[(digest[i] >> 4) & 0xF];
        out[2 * i + 1] = HEX[digest[i] & 0xF];
    }
    return out;
}

struct Sha256CacheEntry {
    std::string path;
    uintmax_t size = 0;
    int64_t mtime_ticks = 0;
    std::string digest;
};

inline std::string cached_sha256_hex_file(const std::filesystem::path &canon, const char *fn)
{
    static constexpr size_t MAX_SHA256_CACHE = 64;
    static std::mutex mu;
    static std::list<Sha256CacheEntry> lru;

    std::string path_str = canon.string();
    uintmax_t fsize = std::filesystem::file_size(canon);
    int64_t mtime =
        static_cast<int64_t>(std::filesystem::last_write_time(canon).time_since_epoch().count());

    {
        std::lock_guard<std::mutex> lock(mu);
        for (auto it = lru.begin(); it != lru.end(); ++it) {
            if (it->path == path_str && it->size == fsize && it->mtime_ticks == mtime) {
                std::string hit = it->digest;
                lru.splice(lru.begin(), lru, it);
                return hit;
            }
        }
    }

    std::string digest = sha256_hex_file(canon, fn);
    {
        std::lock_guard<std::mutex> lock(mu);
        for (auto it = lru.begin(); it != lru.end(); ++it) {
            if (it->path == path_str && it->size == fsize && it->mtime_ticks == mtime) {
                lru.splice(lru.begin(), lru, it);
                return digest;
            }
        }
        lru.push_front({std::move(path_str), fsize, mtime, digest});
        while (lru.size() > MAX_SHA256_CACHE) {
            lru.pop_back();
        }
    }
    return digest;
}

inline std::string resolve_gguf_path(EastValue *model_ref, const char *fn)
{
    std::string raw_s(as_string(field(model_ref, "gguf_path", fn), fn));
    if (raw_s.empty()) {
        throw Error(msg(fn, "model.gguf_path must be non-empty"));
    }
    std::filesystem::path p(raw_s);
    if (p.is_relative()) {
        const char *env_dir = std::getenv("EAST_LLM_MODEL_DIR");
        if (env_dir && *env_dir) {
            std::filesystem::path cand = std::filesystem::path(env_dir) / p;
            if (std::filesystem::is_regular_file(cand)) p = cand;
        }
    }
    if (!std::filesystem::is_regular_file(p)) {
        throw Error(msg(fn, "GGUF model file not found: " + p.string()));
    }
    std::filesystem::path canon = std::filesystem::canonical(p);
    if (EastValue *sha_v = some_value(field(model_ref, "sha256", fn), fn)) {
        std::string expected(as_string(sha_v, fn));
        size_t a = expected.find_first_not_of(" \t\r\n");
        if (a != std::string::npos) {
            size_t b = expected.find_last_not_of(" \t\r\n");
            std::string trimmed = expected.substr(a, b - a + 1);
            std::string actual = cached_sha256_hex_file(canon, fn);
            std::string exp_low = trimmed;
            std::transform(exp_low.begin(), exp_low.end(), exp_low.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            if (actual != exp_low) {
                throw Error(msg(fn, "SHA-256 mismatch for '" + canon.string() + "': expected " +
                                        expected + ", got " + actual));
            }
        }
    }
    return canon.string();
}

/* ============================================================================
 * Upstream llama.cpp JSON Schema -> GBNF Grammar Compiler (libllama-common)
 * ============================================================================ */

inline std::string compile_json_schema_to_gbnf(const std::string &schema_json, const char *fn)
{
    try {
        common_json parsed = common_json::parse(schema_json);
        if (!parsed.is_object()) {
            throw Error(msg(fn, "JSON Schema must be a JSON object"));
        }
        return json_schema_to_grammar(parsed, /*force_gbnf=*/true);
    } catch (const Error &) {
        throw;
    } catch (const std::exception &e) {
        throw Error(msg(fn, std::string("json_schema_to_grammar failed: ") + e.what()));
    }
}

/* ============================================================================
 * Strict East JsonReader Decode Helper
 * ============================================================================ */

struct StrictDecodeResult {
    bool ok = false;
    ValuePtr value;
    std::string parse_error;
    std::string parse_pointer;
};

inline StrictDecodeResult decode_east_json_strict(EastType *target_type, std::string_view raw_json)
{
    StrictDecodeResult out;
    size_t a = raw_json.find_first_not_of(" \t\r\n");
    if (a == std::string_view::npos) {
        out.ok = false;
        out.parse_error = "empty JSON output";
        out.parse_pointer = "";
        return out;
    }
    size_t b = raw_json.find_last_not_of(" \t\r\n");
    std::string_view trimmed = raw_json.substr(a, b - a + 1);

    char *err = nullptr;
    char *open_ptr = nullptr;
    EastJsonReader *reader =
        east_json_reader_open_ex(trimmed.data(), trimmed.size(), "", false, &open_ptr, &err);
    if (!reader) {
        out.ok = false;
        out.parse_error = err ? std::string(err) : "JSON open failed";
        out.parse_pointer = open_ptr ? std::string(open_ptr) : "";
        if (err) std::free(err);
        if (open_ptr) std::free(open_ptr);
        return out;
    }
    if (open_ptr) std::free(open_ptr);
    EastValue *val = east_json_reader_read(reader, target_type, &err);
    if (!val) {
        const char *rptr = east_json_reader_error_pointer(reader);
        out.ok = false;
        out.parse_error = err ? std::string(err) : "JSON decode failed";
        out.parse_pointer = rptr ? std::string(rptr) : "";
        if (err) std::free(err);
        east_json_reader_free(reader);
        return out;
    }
    ValuePtr held(val);
    /* An answer with prose after it is not one */
    if (!east_json_reader_expect_end(reader, &err)) {
        const char *rptr = east_json_reader_error_pointer(reader);
        out.parse_error = err ? std::string(err) : "expected end of document";
        out.parse_pointer = rptr ? std::string(rptr) : "";
        if (err) std::free(err);
        east_json_reader_free(reader);
        return out;
    }
    east_json_reader_free(reader);
    out.ok = true;
    out.value = std::move(held);
    return out;
}

/* ============================================================================
 * Shared llama.cpp / ggml Dynamic Backend Bootstrap
 * ============================================================================ */

inline void silent_llama_log(enum ggml_log_level level, const char *text, void *user_data)
{
    (void)user_data;
    const char *verbose = std::getenv("EAST_LLM_VERBOSE");
    if (verbose && std::strcmp(verbose, "1") == 0) {
        std::fputs(text, stderr);
        return;
    }
    if (level >= GGML_LOG_LEVEL_ERROR) {
        std::fputs(text, stderr);
    }
}

inline std::string llm_library_dir()
{
#ifndef _WIN32
    Dl_info info;
    if (dladdr(reinterpret_cast<const void *>(&silent_llama_log), &info) && info.dli_fname) {
        std::string path(info.dli_fname);
        size_t slash = path.rfind('/');
        if (slash != std::string::npos) return path.substr(0, slash);
    }
#endif
    return ".";
}

inline void ensure_llama_initialized()
{
    static std::once_flag once;
    std::call_once(once, []() {
        llama_log_set(silent_llama_log, nullptr);
        std::string dir = llm_library_dir();
        std::vector<std::string> search_dirs = {
            dir,
            dir + "/../llama.cpp/lib",
        };
#ifdef EAST_LLAMA_LIB_DIR
        search_dirs.emplace_back(EAST_LLAMA_LIB_DIR);
#endif
        for (const auto &d : search_dirs) {
            if (std::filesystem::is_directory(d)) {
                ggml_backend_load_all_from_path(d.c_str());
            }
        }
        if (ggml_backend_dev_count() == 0) {
            ggml_backend_load_all();
        }
        llama_backend_init();
    });
}

struct BackendInventory {
    bool has_cuda = false;
    bool has_gpu = false;
    std::vector<std::string> names;
    std::string cuda_label;
    std::string gpu_label;
};

inline BackendInventory probe_llama_backends()
{
    ensure_llama_initialized();
    BackendInventory inv;
    size_t n = ggml_backend_dev_count();
    for (size_t i = 0; i < n; i++) {
        ggml_backend_dev_t dev = ggml_backend_dev_get(i);
        if (!dev) continue;
        const char *name = ggml_backend_dev_name(dev);
        const char *desc = ggml_backend_dev_description(dev);
        enum ggml_backend_dev_type dtype = ggml_backend_dev_type(dev);
        std::string sname = name ? name : "UNKNOWN";
        if (std::find(inv.names.begin(), inv.names.end(), sname) == inv.names.end()) {
            inv.names.push_back(sname);
        }
        if (dtype == GGML_BACKEND_DEVICE_TYPE_GPU || dtype == GGML_BACKEND_DEVICE_TYPE_IGPU) {
            inv.has_gpu = true;
            std::string label = sname + " (" + (desc ? desc : "GPU") + ")";
            if (inv.gpu_label.empty()) inv.gpu_label = label;
            if (sname.rfind("CUDA", 0) == 0) {
                inv.has_cuda = true;
                if (inv.cuda_label.empty()) inv.cuda_label = label;
            }
        }
    }
    if (inv.names.empty()) inv.names.push_back("CPU");
    return inv;
}

} // namespace llm
} // namespace east_ds

#endif
