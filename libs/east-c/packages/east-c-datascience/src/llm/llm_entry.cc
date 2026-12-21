/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Exported entry table for libeast-c-llm.so (loaded lazily by llm_stub.cc). */
#include "llm_entry.h"
#include "llm_internal.h"

extern "C" EAST_DS_API const EastLlmEntry *east_llm_entry(void)
{
    static const EastLlmEntry ENTRY = {
        EAST_LLM_ENTRY_ABI,
        east_ds::llm::llm_info_impl,
        east_ds::llm::llm_generate_impl,
        east_ds::llm::llm_generate_typed_impl,
        east_ds::llm::llm_generate_batch_impl,
        east_ds::llm::llm_generate_batch_typed_impl,
        east_ds::llm::llm_score_logprobs_impl,
        east_ds::llm::llm_backend_state_cstr,
    };
    return &ENTRY;
}
