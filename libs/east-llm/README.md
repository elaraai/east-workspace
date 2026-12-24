# East LLM

> Language models from the East language

An East program asks a model for a value of an East type and gets one back, or
is told why not. The same program runs on llama.cpp or PyTorch, and an adapter
fine-tuned from typed examples loads on both.

## Packages

| Package | What it is |
|---|---|
| [`@elaraai/east-llm`](packages/east-llm) | The East types and the `LLM.*` functions, with the examples and the suites both runtimes replay |
| [`elaraai-east-py-llm`](../east-py/packages/east-py-llm) | Python: inference and fine-tuning, on PyTorch |
| [`@elaraai/east-c-llm`](../east-c/packages/east-c-llm) | C: inference, on llama.cpp |

The two runtimes sit beside their own, where the uv lock and the CMake build
are.

## Development

```bash
make build        # the TypeScript
make test-export  # the shared suites, for the runtimes to replay
make lint
make -C ../east-py test-east-py-llm
make -C ../east-c fetch-llama build test-east-c-llm EAST_C_LLM=ON
```

## License

See [`LICENSE.md`](LICENSE.md); the two runtimes are BUSL-1.1.
