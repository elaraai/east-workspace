/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* The C surface: the platform functions' registration, and the versions. */
#include "llm_internal.h"

#include <east_llm/east_llm.h>

#include <string>

#ifndef EAST_LLM_VERSION
#define EAST_LLM_VERSION "unknown"
#endif
#ifndef EAST_LLM_LLAMA_VERSION
#define EAST_LLM_LLAMA_VERSION "unknown"
#endif

namespace llm = east_ds::llm;

/* The two generics decode into the type the call declares, so every type they
 * are called with has the one implementation. */
static PlatformFn generate_typed_for(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return llm::llm_generate_typed_impl;
}

static PlatformFn generate_batch_typed_for(EastType **type_params, size_t num_type_params)
{
    (void)type_params;
    (void)num_type_params;
    return llm::llm_generate_batch_typed_impl;
}

extern "C" void east_llm_register_all(PlatformRegistry *reg)
{
    platform_registry_add(reg, "llm_info", llm::llm_info_impl, false);
    platform_registry_add(reg, "llm_generate", llm::llm_generate_impl, false);
    platform_registry_add_generic(reg, "llm_generate_typed", generate_typed_for, false);
    platform_registry_add(reg, "llm_generate_batch", llm::llm_generate_batch_impl, false);
    platform_registry_add_generic(reg, "llm_generate_batch_typed", generate_batch_typed_for, false);
    platform_registry_add(reg, "llm_score_logprobs", llm::llm_score_logprobs_impl, false);
}

extern "C" const char *east_llm_version(void)
{
    return EAST_LLM_VERSION;
}

extern "C" const char *east_llm_libraries(void)
{
    static const std::string LIBRARIES =
        std::string("llama.cpp " EAST_LLM_LLAMA_VERSION " on ") + llm::llm_backend_state_cstr();
    return LIBRARIES.c_str();
}
