/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* The seam between east-c-datascience and its llama.cpp LlmInference half.
 *
 * libeast-c-datascience registers the 6 LlmInference platform functions as
 * stubs (llm_stub.cc); the first call opens libeast-c-llm beside it, which
 * links llama.cpp + libllama-common (with dynamic CPU/CUDA ggml backends) and
 * takes this table from it (llm_entry.cc). Fine-tuning (LlmFinetuning) lives
 * in east-py-datascience only. */
#ifndef EAST_DATASCIENCE_LLM_ENTRY_H
#define EAST_DATASCIENCE_LLM_ENTRY_H

#include <east/platform.h>
#include <east_datascience/east_datascience.h>

#define EAST_LLM_ENTRY_ABI 2

typedef struct {
    int abi;
    PlatformFn llm_info;
    PlatformFn llm_generate;
    PlatformFn llm_generate_typed;
    PlatformFn llm_generate_batch;
    PlatformFn llm_generate_batch_typed;
    PlatformFn llm_score_logprobs;
    /* Human-readable backend status for `east-c version`. */
    const char *(*state)(void);
} EastLlmEntry;

#ifdef __cplusplus
extern "C" {
#endif
EAST_DS_API const EastLlmEntry *east_llm_entry(void);
#ifdef __cplusplus
}
#endif

#endif
