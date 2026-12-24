# east-py-llm

> Language models for the East language on the Python runtime

Runs, constrains and fine-tunes language models from East programs, on PyTorch:
`LLM.generateTyped(Answer, model, …)` gives back an East value of type
`Answer`, or says why not. The types and functions are
[`@elaraai/east-llm`](https://www.npmjs.com/package/@elaraai/east-llm);
`@elaraai/east-c-llm` runs the inference half on llama.cpp.

```bash
uv add "elaraai-east-py-llm[torch]"
east-py run program.json -p east_py_llm
```

A model is a GGUF file in the directory `EAST_LLM_MODEL_DIR` names.

## License

[BUSL-1.1](LICENSE.md). Copyright (c) 2025 Elara AI Pty Ltd.
