/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* LlmInference registration in libeast-c-datascience: 6 stubs (4 concrete +
 * 2 generic) that lazily dlopen libeast-c-llm beside this library on first
 * call and forward to it. Without llama.cpp the rest of the package is
 * unaffected. */
#include "llm_entry.h"

#include <east/eval_result.h>

#include <mutex>
#include <string>

#ifndef _WIN32
#include <dlfcn.h>
#endif

namespace east_ds
{

namespace
{

#ifdef __APPLE__
const char *LLM_LIBRARY = "libeast-c-llm.dylib";
#else
const char *LLM_LIBRARY = "libeast-c-llm.so";
#endif
const char *FETCH = "make -C libs/east-c fetch-llama";

std::once_flag g_once;
const EastLlmEntry *g_entry = nullptr;
std::string g_error;
std::string g_state;

std::string library_dir()
{
#ifndef _WIN32
    Dl_info info;
    if (dladdr(reinterpret_cast<void *>(&east_datascience_register_all), &info) && info.dli_fname) {
        std::string path(info.dli_fname);
        size_t slash = path.rfind('/');
        if (slash != std::string::npos) return path.substr(0, slash);
    }
#endif
    return ".";
}

void load()
{
#ifdef _WIN32
    g_error = "the LlmInference family is not available on Windows";
    g_state = "llm: not available on Windows";
#else
    std::string path = library_dir() + "/" + LLM_LIBRARY;
    void *lib = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!lib) {
        const char *reason = dlerror();
        std::string why = reason ? reason : "dlopen failed";
        g_error = "the LlmInference family did not load (" + why +
                  "). llama.cpp is installed beside east-c-datascience by `" + FETCH + "`";
        g_state = "llm: not installed (run `" + std::string(FETCH) + "`; " + why + ")";
        return;
    }
    auto entry_fn = reinterpret_cast<const EastLlmEntry *(*)(void)>(dlsym(lib, "east_llm_entry"));
    const EastLlmEntry *entry = entry_fn ? entry_fn() : nullptr;
    if (!entry || entry->abi != EAST_LLM_ENTRY_ABI) {
        g_error = path + " is not this east-c-datascience's LlmInference library";
        g_state = "llm: " + g_error;
        dlclose(lib);
        return;
    }
    g_entry = entry;
    g_state = entry->state ? entry->state() : "llm: loaded";
#endif
}

const EastLlmEntry *entry()
{
    std::call_once(g_once, load);
    return g_entry;
}

EvalResult forward(const char *fn, PlatformFn EastLlmEntry::*member, EastValue **args,
                   size_t num_args, EastType **input_types, size_t num_input_types,
                   EastType *output_type)
{
    const EastLlmEntry *e = entry();
    if (!e) return eval_error((std::string(fn) + ": " + g_error).c_str());
    return (e->*member)(args, num_args, input_types, num_input_types, output_type);
}

EvalResult llm_info_stub(EastValue **args, size_t num_args, EastType **input_types,
                         size_t num_input_types, EastType *output_type)
{
    return forward("llm_info", &EastLlmEntry::llm_info, args, num_args, input_types,
                   num_input_types, output_type);
}

EvalResult llm_generate_stub(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type)
{
    return forward("llm_generate", &EastLlmEntry::llm_generate, args, num_args, input_types,
                   num_input_types, output_type);
}

EvalResult llm_generate_typed_stub(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    return forward("llm_generate_typed", &EastLlmEntry::llm_generate_typed, args, num_args,
                   input_types, num_input_types, output_type);
}

PlatformFn llm_generate_typed_factory(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return llm_generate_typed_stub;
}

EvalResult llm_generate_batch_stub(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    return forward("llm_generate_batch", &EastLlmEntry::llm_generate_batch, args, num_args,
                   input_types, num_input_types, output_type);
}

EvalResult llm_generate_batch_typed_stub(EastValue **args, size_t num_args, EastType **input_types,
                                         size_t num_input_types, EastType *output_type)
{
    return forward("llm_generate_batch_typed", &EastLlmEntry::llm_generate_batch_typed, args,
                   num_args, input_types, num_input_types, output_type);
}

PlatformFn llm_generate_batch_typed_factory(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return llm_generate_batch_typed_stub;
}

EvalResult llm_score_logprobs_stub(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    return forward("llm_score_logprobs", &EastLlmEntry::llm_score_logprobs, args, num_args,
                   input_types, num_input_types, output_type);
}

} // namespace

void register_llm(PlatformRegistry *reg)
{
    platform_registry_add(reg, "llm_info", llm_info_stub, false);
    platform_registry_add(reg, "llm_generate", llm_generate_stub, false);
    platform_registry_add_generic(reg, "llm_generate_typed", llm_generate_typed_factory, false);
    platform_registry_add(reg, "llm_generate_batch", llm_generate_batch_stub, false);
    platform_registry_add_generic(reg, "llm_generate_batch_typed", llm_generate_batch_typed_factory,
                                  false);
    platform_registry_add(reg, "llm_score_logprobs", llm_score_logprobs_stub, false);
}

const std::string &llm_state()
{
    entry();
    return g_state;
}

} // namespace east_ds
