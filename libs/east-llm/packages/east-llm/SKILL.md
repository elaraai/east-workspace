---
name: east-llm
description: "Language models from the East language, run on the user's own hardware: TypeScript types and LLM.* functions, on llama.cpp (east-c-llm) and PyTorch (east-py-llm). Use when an East program needs to (1) ask a local GGUF model for text, one conversation or a batch (LLM.generate, LLM.generateBatch); (2) get an East value of a given type from a model, constrained to its JSON Schema and strictly decoded (LLM.generateTyped, LLM.generateBatchTyped); (3) score how likely a model finds a conversation (LLM.scoreLogprobs) or inspect it (LLM.info); (4) fine-tune a LoRA adapter from typed examples (LLM.sft) or from a reward written in East (LLM.grpo), and re-scale it (LLM.exportGgufLora); (5) multi-turn chat messages, private reasoning, chat protocols (atem, chatml, llama3, raw); (6) run any of these in an e3 task. Not for hosted model APIs."
---

# East LLM

Runs, constrains and fine-tunes language models from East programs. This is
part of the platform's **Reason** layer: a model earns its place by improving a
decision, so ask it for a typed value a decision can use, not for prose. The
TypeScript is types and declarations; a program runs on `east-py-llm` (PyTorch:
everything) or `east-c-llm` (llama.cpp: inference and scoring).

## Before writing code — search the example index

Every East API has a tested example in the plugin's index — the index IS the
API reference, printed from each example's IR in TypeScript or python. Before
writing or changing East code:

1. Call `mcp__plugin_east_east__search_east_examples` for each capability you
   are about to use — `language: "python"` for east-py, `"typescript"`
   otherwise. Summaries come back first: id, signature, the inputs and the
   expected result, a few hundred bytes each.
2. Fetch the one or two that match with `mcp__plugin_east_east__get_east_example`
   and pattern your code on them.
3. Do not read `node_modules/@elaraai/**` or `*.examples.ts` files wholesale,
   and do not reason from `.d.ts` signatures: the index holds the same
   programs, exact and far cheaper, and the signatures omit the runtime rules
   that make East code correct.

Nothing is injected for you; the search is the step.


## Quick start

```typescript
import { ArrayType, BooleanType, East, StringType, StructType, none, variant } from "@elaraai/east";
import { LLM } from "@elaraai/east-llm";

const Triage = StructType({ urgent: BooleanType, reason: StringType });

const triage = East.function(
    [LLM.Types.BaseModelRefType, StringType, LLM.Types.InferConfigType],
    LLM.Types.TypedResponseType(Triage),
    ($, model, ticket, config) => {
        const messages = $.const([
            variant("system", "Say whether the ticket is urgent, and why."),
            variant("user", ticket),
        ], ArrayType(LLM.Types.MessageType));
        return LLM.generateTyped(Triage, model, none, messages, config);
    },
);
```

## Decision tree

```
Task → What do you need?
    │
    ├─ An answer a program uses → .generateTyped(T, model, adapter, messages, config)
    │   └─ several conversations → .generateBatchTyped(T, model, adapter, batches, config)
    ├─ An answer a person reads → .generate(model, adapter, messages, config) · .generateBatch(…)
    ├─ How likely the model finds a text → .scoreLogprobs(model, adapter, messages, config) → Array<Float>
    ├─ What a model is, what it can run on → .info(model)
    └─ A better model for one job (python only)
        ├─ from examples with known answers → .sft(T, model, initAdapter, train, eval, config)
        ├─ from a reward you can compute → .grpo(T, C, model, initAdapter, prompts, rewardFn, config)
        └─ the same adapter, weaker or stronger → .exportGgufLora(adapter, defaultScale)
```

Types are under `LLM.Types`: `BaseModelRefType`, `MessageType`,
`InferConfigType`, `TypedResponseType(T)`, `SftExampleType(T)`,
`GrpoPromptType(C)`, `TypedCandidateType(T)`, `ModelBlobType` and the rest.

## Contracts

### A typed answer

- `T` goes in as an East type. Its JSON Schema constrains what the model can
  write, token by token; a type with no JSON form (one holding a function) is
  refused when the program is built.
- **Check `value`: a typed answer can still be `none`.** The constraint holds
  the form, not the length: an answer cut at `max_tokens` does not decode.
  `parse_error` says why, `parse_pointer` where (RFC 6901), and `raw_json` is
  what was written. One bad answer does not fail a batch.
- The constraint is on the form alone. Hold the content (a name that must
  exist, a total that must add up) with East after it.
- `.generate` is free text, unless `config.grammar_override` gives a JSON
  Schema of your own.

### Messages

- A conversation is an `Array<MessageType>`, of `system`, `user`, `assistant`
  and `tool` turns. Nothing is kept between calls: send every turn each time.
- `chat_protocol` must be the one the model was trained with.
- `reasoning_effort: some(…)` asks a model that has one (`atem`) for a private
  trace first. It comes back in `reasoning`, apart from the answer, and is not
  held to the schema; its tokens count toward `max_tokens`.

### Models

- `gguf_path` is resolved in the directory `EAST_LLM_MODEL_DIR` names on the
  machine that runs the program. The program never carries the model, and
  nothing downloads one. Give `sha256` to be sure which file it is.
- An adapter (`ModelBlobType`) is an East value: keep it as a dataset. It
  belongs to the base model it was trained on. One trained on python loads on
  either runtime.
- `temperature: 0.0` takes the likeliest token each time; above it, `seed`
  starts the sampling. Do not expect the two runtimes, or two devices, to write
  the same text.

### Fine-tuning

- `target` in an SFT example is a value of `T`, not its text.
- A GRPO reward is an East function `(id, candidate, context) → Float`, run in
  the training process. `candidate.value` is `none` when a rollout did not
  decode, so reward that case too.

## Running it in e3

```typescript
e3.task("triage", [model, tickets, config], fn, {
    runner: { runtime: "east-c", platforms: ["east-c-std", "east-c-llm"] },
});
```

| Runner | Platform | Has |
|---|---|---|
| `east-c` | `east-c-llm` (`npm install @elaraai/east-c-llm`) | inference and scoring |
| `east-py` | `east-py-llm` (`uv add "elaraai-east-py-llm[torch]"`) | the same, and fine-tuning |

A task moves between them by changing its runner and nothing else. **Give a task
that fine-tunes an `east-py` runner**: on `east-c` it exports, and fails when it
runs. (An imported function that fine-tunes is refused at export.) Nothing runs
on the Node runtime.

## From python

`east_py_llm` exports each function as a `@East.platform_function`. In an East
body the generic ones take the type first, as TypeScript does. Called directly
they are built for their types first:
`llm_generate_typed(None, Answer)(model, adapter, messages, config)`.

## Related skills

- **e3** — tasks, runners, and keeping an adapter as a dataset.
- **east** — the language; its JSON Schema contracts say how each type is
  written.
- **east-py-datascience** — forecasting, optimisation and the rest of the
  Reason layer. Prefer it wherever the inputs are numbers.
