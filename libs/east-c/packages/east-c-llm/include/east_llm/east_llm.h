/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
#ifndef EAST_LLM_H
#define EAST_LLM_H

/*
 * east-c-llm: @elaraai/east-llm's inference functions on the C runtime, on
 * llama.cpp: the same names, East types and semantics as east-py-llm, so a
 * task moves between the runners by changing its runner and nothing else.
 * Fine-tuning is east-py-llm's alone.
 *
 * The implementation is C++; this header is the C surface. It is a shared
 * library the runner opens at run time (east-c-cli/src/package_loader.c),
 * which resolves these entry points by name and binds the library's east-c
 * calls to the runtime the binary carries, so the library links none of east-c
 * itself. Every other symbol of the library is hidden.
 */

#include <east/platform.h>

#if defined(_WIN32)
#define EAST_LLM_API __declspec(dllexport)
#elif defined(__GNUC__)
#define EAST_LLM_API __attribute__((visibility("default")))
#else
#define EAST_LLM_API
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* llm_info, llm_generate, llm_generate_typed, llm_generate_batch,
 * llm_generate_batch_typed and llm_score_logprobs. */
EAST_LLM_API void east_llm_register_all(PlatformRegistry *reg);

/* The east-c version this library was built with: the runner refuses another. */
EAST_LLM_API const char *east_llm_version(void);

/* The llama.cpp release this build links and the devices it found, for
 * `east-c version`. */
EAST_LLM_API const char *east_llm_libraries(void);

#ifdef __cplusplus
}
#endif

#endif
