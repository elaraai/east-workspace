/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */
/* Internal C++ declarations shared between llm_infer.cc and register_all.cc. */
#ifndef EAST_LLM_INTERNAL_H
#define EAST_LLM_INTERNAL_H

#include <east/eval_result.h>
#include <east/types.h>
#include <east/values.h>

namespace east_ds
{
namespace llm
{

EvalResult llm_info_impl(EastValue **args, size_t num_args, EastType **input_types,
                         size_t num_input_types, EastType *output_type);
EvalResult llm_generate_impl(EastValue **args, size_t num_args, EastType **input_types,
                             size_t num_input_types, EastType *output_type);
EvalResult llm_generate_typed_impl(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type);
EvalResult llm_generate_batch_impl(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type);
EvalResult llm_generate_batch_typed_impl(EastValue **args, size_t num_args, EastType **input_types,
                                         size_t num_input_types, EastType *output_type);
EvalResult llm_score_logprobs_impl(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type);

/* The devices llama.cpp found, by name: "CPU", "CUDA0, CPU". */
const char *llm_backend_state_cstr(void);

} // namespace llm
} // namespace east_ds

#endif
