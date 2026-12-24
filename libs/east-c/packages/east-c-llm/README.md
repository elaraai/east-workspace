# east-c-llm

> Language models for the East C runtime, on llama.cpp

[`@elaraai/east-llm`](https://www.npmjs.com/package/@elaraai/east-llm)'s inference
functions on `east-c`: the same names, East types and semantics as
`east-py-llm`, so a task moves between the runners by changing its runner and
nothing else, and the suite east-llm's specs export runs on both unchanged.
Fine-tuning is `east-py-llm`'s alone; an adapter it makes loads here.

| Function | What it does |
|---|---|
| `llm_info` | What a model is, and the devices found |
| `llm_generate`, `llm_generate_batch` | Text from a conversation, or from several |
| `llm_generate_typed`, `llm_generate_batch_typed` | An East value of the type asked for, held to its JSON Schema as it is written, or why there is none |
| `llm_score_logprobs` | The log-probability of each token of a conversation |

## Install

```bash
npm install @elaraai/east-c-cli @elaraai/east-c-llm
npx east-c version -p east-c-llm      # the package, llama.cpp, the devices, where it was found
npx east-c run program.json -p east-c-llm
```

`@elaraai/east-c-llm-linux-x64`, its optional dependency, holds `lib/`:
`libeast-c-llm.so`, llama.cpp's libraries and its licence. The runner looks for
it as it does for every package (`packages/east-c-cli/src/package_loader.c`):
in `EAST_C_PACKAGE_PATH`, beside itself in a flat `node_modules`, under
`/usr/local/lib/east-c`, and in the build tree. A library built for another
east-c version is refused.

A model is a GGUF file in the directory `EAST_LLM_MODEL_DIR` names.

## Build

From `libs/east-c`:

```bash
make fetch-llama                      # once: the pinned llama.cpp, built at build-deps/llama.cpp
make build EAST_C_LLM=ON
make -C ../east-llm test-export && make test-east-c-llm
make stage-llm                        # what the npm package ships (build/stage-llm/lib)
```

## License

[BUSL-1.1](LICENSE.md). llama.cpp is MIT, and its licence ships with its libraries.
