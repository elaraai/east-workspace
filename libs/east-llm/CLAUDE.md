# east-llm

Language models from East: run one, hold it to an East type, fine-tune it.
This lib is the TypeScript; the implementations are packages of the runtimes'
own libs.

| Package | Purpose |
|---|---|
| `packages/east-llm` | `@elaraai/east-llm`: the types, the `LLM.*` functions, examples and the shared suites. Backs the `east:east-llm` plugin skill |
| `../east-py/packages/east-py-llm` | Inference and fine-tuning on PyTorch |
| `../east-c/packages/east-c-llm` | Inference on llama.cpp |

## Commands

```bash
make build        # tsc
make test         # build, then the specs (they export IR; nothing here runs a model)
make test-export  # the suites as IR, into EAST_LLM_IR_DIR
make lint         # eslint, with the East rules
```

What runs a model replays that IR: `make -C ../east-py test-east-py-llm`, and
`make -C ../east-c test-east-c-llm` after `make fetch-llama` and
`make build EAST_C_LLM=ON` there. Both use the tiny model at
`packages/east-llm/test/fixtures`, which `EAST_LLM_MODEL_DIR` names.

## Rules

- **The two runtimes are one contract.** A change to what a function does is a
  change to `east-py-llm` and `east-c-llm` together, with a case in
  `packages/east-llm/test/inference.spec.ts`, which both replay. Fine-tuning
  is Python's alone.
- **Datascience and this lib are apart.** `ModelBlobType` in
  `@elaraai/east-py-datascience` has no case of this lib's: an adapter is
  `LLM.Types.ModelBlobType`. What the two share is datascience's `NnDeviceType`
  and, in the runtimes, its device choice.
- **A model is never committed or published.** The one in `test/fixtures` is
  made by `../east-py/packages/east-py-llm/tests/fixtures/make_tiny_llm_fixture.py`.

## See also

- [`packages/east-llm/STANDARDS.md`](packages/east-llm/STANDARDS.md)
- [`packages/east-llm/SKILL.md`](packages/east-llm/SKILL.md), the
  `east:east-llm` plugin skill. **DO NOT EDIT casually**.
