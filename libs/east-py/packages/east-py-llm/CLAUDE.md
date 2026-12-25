# east-py-llm

`@elaraai/east-llm`'s functions on PyTorch: inference and LoRA fine-tuning.

- `inference_impl.py`, `finetuning_impl.py` — the platform functions.
- `_gguf.py`, `_model.py` — a GGUF file read, and the model run from it.
- `_tokenizer.py`, `_grammar.py` — chat formats and tokens, and the JSON Schema
  constraint.
- `_runtime.py` — which model, device and adapter a call uses, and the cache.

## Rules

- **The two runtimes are one contract.** `east-c-llm` has the same functions,
  chat formats and messages; a change to one is a change to both, with a case
  in `libs/east-llm/packages/east-llm/test/inference.spec.ts`.
- **`torch` is optional** and pinned in the extras, at the version datascience
  pins: [`PYTHON_OPTIONAL_DEPS.md`](../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md).

## See also

- [`../../../east-llm/CLAUDE.md`](../../../east-llm/CLAUDE.md) — the lib.
- [`../../CLAUDE.md`](../../CLAUDE.md) — lib-level overview.
