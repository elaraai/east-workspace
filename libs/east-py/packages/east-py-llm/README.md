# east-py-llm

> Language models for the East language on the Python runtime

[![License: BSL 1.1](https://img.shields.io/badge/License-BSL%201.1-orange.svg)](LICENSE.md)

**east-py-llm** runs, constrains and fine-tunes language models from [East](https://github.com/elaraai/east-workspace/tree/main/libs/east) programs, on PyTorch. The types and functions are [`@elaraai/east-llm`](https://www.npmjs.com/package/@elaraai/east-llm); [`@elaraai/east-c-llm`](https://www.npmjs.com/package/@elaraai/east-c-llm) runs the inference half on llama.cpp.

## Installation

```bash
uv add "elaraai-east-py-llm[torch]"
```

The `torch` extra pins the PyTorch the release was tested with, which its images hold.

## Usage

```bash
east-py run program.json -p east_py_llm
```

A model is a GGUF file in the directory `EAST_LLM_MODEL_DIR` names.

## Models

It runs what its tests hold to llama.cpp, and refuses the rest as the model loads, by the name of what it does not know. The C runtime runs many more.

| | What it runs |
|---|---|
| Architecture | `muse-glimmer`, `llama` (Llama 3 and later, SmolLM2), `qwen2`, `qwen3` |
| Vocabulary | byte-level BPE, split by `inkling2`, `llama4`, `gpt-4o`, `llama-bpe`, `llama3`, `llama-v3`, `smaug-bpe`, `qwen2`, `deepseek-r1-qwen`, `smollm`, `gpt-2` or `default` |
| Positions | the factors of Llama 3.1 and later; no linear, YaRN or LongRoPE scaling |
| Weights | F32, F16, BF16, Q8_0, Q6_K, Q4_K, Q4_0, in one file |

A SentencePiece vocabulary (Llama 2, Mistral 7B, TinyLlama) is refused.

`grammar_override` takes a JSON Schema of types, constants, choices, structs, lists and references. A keyword it does not hold an answer to as it is written, such as `maximum`, `maxLength`, `pattern` or `allOf`, is refused before the model loads, by its name and its place.

## Fine-tuning

- Training that starts from an adapter goes on at that adapter's rank, alpha, target modules and scaling, and from its scale. A `config.lora` that says otherwise is refused, naming both.
- `llm_finetune_sft` returns the weights of the least evaluation loss, and the last step's where `eval_every_steps` asks for none.
- `llm_finetune_grpo` scores each policy by the rewards of its own replies, the last step's included, and returns the best. `best_step` is how many steps it has taken: 0 is the policy it started from.
- A reward that is not a finite number stops the run, naming the prompt.
- The same inputs and `seed` give the same adapter on one machine, with dropout on.

## Functions

| Function | What it does |
|---|---|
| `llm_info` | What a model is, and the devices found |
| `llm_generate`, `llm_generate_batch` | Text from a conversation, or from several |
| `llm_generate_typed`, `llm_generate_batch_typed` | An East value of the type asked for, held to its JSON Schema, or why there is none |
| `llm_score_logprobs` | The log-probability of each token of a conversation |
| `llm_finetune_sft`, `llm_finetune_grpo` | A LoRA adapter from typed examples, or from a reward written in East |
| `llm_export_gguf_lora` | The same adapter at another scale |

## Development

`make test-east-py-llm`, `make lint` from `libs/east-py`. The suites are `libs/east-llm`'s.

## License

Business Source License 1.1. Production use by for-profit entities requires a commercial license: support@elara.ai. See [LICENSE.md](LICENSE.md).

<!-- Ecosystem — keep in sync with docs/snippets/ECOSYSTEM.md -->

### Ecosystem

- **[East](https://github.com/elaraai/east-workspace/tree/main/libs/east)**: Statically typed, expression-based language with serializable IR. Run portable logic across TypeScript, Python, C, and other runtimes.
  - [@elaraai/east](https://www.npmjs.com/package/@elaraai/east): Core language SDK with type system, expressions, and reference JS compiler

- **[East Node](https://github.com/elaraai/east-workspace/tree/main/libs/east-node)**: Node.js platform functions for I/O, databases, and system operations.
  - [@elaraai/east-node-std](https://www.npmjs.com/package/@elaraai/east-node-std): Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [@elaraai/east-node-io](https://www.npmjs.com/package/@elaraai/east-node-io): SQLite, PostgreSQL, MySQL, MongoDB, Redis, S3, FTP, SFTP, XLSX, XML, compression
  - [@elaraai/east-node-cli](https://www.npmjs.com/package/@elaraai/east-node-cli): CLI for running East IR programs in Node.js

- **[East C](https://github.com/elaraai/east-workspace/tree/main/libs/east-c)**: C11 native runtime for executing East IR. Tarballed for `linux-x64` and `linux-arm64`, attached to each GitHub Release.
  - `east-c`: Core runtime — type system, IR interpreter, 200+ builtins, serialization (Beast2, JSON, CSV, East text)
  - `east-c-std`: Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [@elaraai/east-c-datascience](https://www.npmjs.com/package/@elaraai/east-c-datascience): Native C++ data-science platform package (OR-Tools, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS/NOMAD, Optuna/TPE, NeuralNet/libtorch)
  - `east-c-cli`: CLI for running East IR programs natively

- **[East Python](https://github.com/elaraai/east-workspace/tree/main/libs/east-py)**: Python runtime, standard platform, I/O, and data-science platform functions. Published to PyPI.
  - [east-py](https://pypi.org/project/east-py/): Core Python runtime — type system, IR compiler, 212+ builtins, Cython-accelerated hot paths
  - [east-py-std](https://pypi.org/project/east-py-std/): Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [east-py-io](https://pypi.org/project/east-py-io/): SQLite, PostgreSQL, MySQL, MongoDB, Redis, S3, FTP, SFTP, XLSX, XML, compression
  - [east-py-cli](https://pypi.org/project/east-py-cli/): CLI for running East IR programs in Python
  - [east-py-datascience](https://pypi.org/project/east-py-datascience/) (PyPI) + [@elaraai/east-py-datascience](https://www.npmjs.com/package/@elaraai/east-py-datascience) (npm): Optimization (MADS, Optuna, Scipy, GoogleOR), ML (XGBoost, LightGBM, GP, Sklearn, neural networks as data run by torch or east-c), Bayesian inference (PyMC), causal inference (DoWhy, EconML, ALE)

- **[East LLM](https://github.com/elaraai/east-workspace/tree/main/libs/east-llm)**: Language models from East programs, on your own hardware: typed answers, scoring and LoRA fine-tuning.
  - [@elaraai/east-llm](https://www.npmjs.com/package/@elaraai/east-llm): The East types and `LLM.*` functions
  - [elaraai-east-py-llm](https://pypi.org/project/elaraai-east-py-llm/): Inference and fine-tuning on PyTorch
  - [@elaraai/east-c-llm](https://www.npmjs.com/package/@elaraai/east-c-llm): Inference on llama.cpp

- **[East UI](https://github.com/elaraai/east-workspace/tree/main/libs/east-ui)**: Typed UI component definitions and React renderer, plus VS Code preview.
  - [@elaraai/east-ui](https://www.npmjs.com/package/@elaraai/east-ui): 50+ typed UI components for layouts, forms, charts, tables, overlays
  - [@elaraai/east-ui-components](https://www.npmjs.com/package/@elaraai/east-ui-components): React renderer with Chakra UI v3 styling
  - [@elaraai/e3-ui](https://www.npmjs.com/package/@elaraai/e3-ui): e3 + UI bridge — Data bindings, `e3.ui()` task, manifest
  - [@elaraai/e3-ui-components](https://www.npmjs.com/package/@elaraai/e3-ui-components): React Query hooks and preview components for the e3 API
  - [@elaraai/e3-ui-cli](https://www.npmjs.com/package/@elaraai/e3-ui-cli): Browse an e3 repository in the terminal (`e3-ui [repo]`), and render east-ui / e3-ui components to PNG (`e3-ui shot`)

- **[e3 — East Execution Engine](https://github.com/elaraai/east-workspace/tree/main/libs/e3)**: Durable execution engine for running East pipelines at scale. Git-like content-addressable storage, automatic memoization, reactive dataflow, real-time monitoring.
  - [@elaraai/e3](https://www.npmjs.com/package/@elaraai/e3): SDK for authoring e3 packages with typed tasks and pipelines
  - [@elaraai/e3-core](https://www.npmjs.com/package/@elaraai/e3-core): Object store, dataflow orchestrator, execution state
  - [@elaraai/e3-types](https://www.npmjs.com/package/@elaraai/e3-types): Shared type definitions for e3 packages
  - [@elaraai/e3-cli](https://www.npmjs.com/package/@elaraai/e3-cli): `e3 repo`, `e3 package`, `e3 workspace`, `e3 dataflow run`, `e3 watch`, `e3 task logs` commands
  - [@elaraai/e3-api-client](https://www.npmjs.com/package/@elaraai/e3-api-client): HTTP client for remote e3 repositories
  - [@elaraai/e3-api-server](https://www.npmjs.com/package/@elaraai/e3-api-server): REST API server for e3 repositories
  - [@elaraai/e3-api-tests](https://www.npmjs.com/package/@elaraai/e3-api-tests): Shared API compliance test suites

## Links

- **Website**: https://elaraai.com/
- **Repository**: https://github.com/elaraai/east-workspace
- **Issues**: https://github.com/elaraai/east-workspace/issues
- **Email**: support@elara.ai

<!-- About Elara — keep in sync with docs/snippets/ABOUT_ELARA.md -->

## About Elara

East is developed by [Elara AI Pty Ltd](https://elaraai.com/), an AI-powered platform that creates economic digital twins of businesses that optimize performance. Elara combines business objectives, decisions and data to help organizations make data-driven decisions across operations, purchasing, sales and customer engagement, and project and investment planning. East powers the computational layer of Elara solutions, enabling the expression of complex business logic and data in a simple, type-safe and portable language.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*
