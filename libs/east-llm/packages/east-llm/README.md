# @elaraai/east-llm

> Language models from the East language: TypeScript definitions

Ask a model for a value of an East type:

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

The model can write only what `Triage`'s JSON Schema allows, and the answer is
decoded strictly: `value` is the value, or `parse_error` and `parse_pointer`
say what was wrong and where, as when it ran out of tokens part way.

## Install

```bash
npm install @elaraai/east-llm @elaraai/east @elaraai/east-node-std @elaraai/east-py-datascience
```

and a runtime, which is what runs a model:

| Runtime | Package | Runs |
|---|---|---|
| Python | `elaraai-east-py-llm[torch]` | everything, on PyTorch |
| C | `@elaraai/east-c-llm` beside `@elaraai/east-c-cli` | inference and scoring, on llama.cpp |

A model is a GGUF file in the directory `EAST_LLM_MODEL_DIR` names on the
machine that runs the program.

## What there is

| Function | Runtimes |
|---|---|
| `LLM.info` | both |
| `LLM.generate`, `LLM.generateBatch` | both |
| `LLM.generateTyped`, `LLM.generateBatchTyped` | both |
| `LLM.scoreLogprobs` | both |
| `LLM.sft`, `LLM.grpo`, `LLM.exportGgufLora` | Python |

## License

Dual AGPL-3.0 / Commercial. See [`LICENSE.md`](LICENSE.md).
