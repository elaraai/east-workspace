/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * East LLM - run, constrain and fine-tune language models from East.
 *
 * {@link LLM} holds the platform functions and, under `LLM.Types`, their East
 * types. `east-c-llm` runs the inference half on llama.cpp; `east-py-llm` runs
 * all of it on PyTorch.
 *
 * @packageDocumentation
 */

export { LLM } from "./llm.js";
