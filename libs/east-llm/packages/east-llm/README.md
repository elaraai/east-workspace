# East LLM

> Language models from the East language

[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE.md)
[![Node Version](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org)

**East LLM** provides the types and functions an [East](https://github.com/elaraai/east-workspace/tree/main/libs/east) program runs a language model with: ask for a value of an East type and get one back, or be told why not. A program runs on llama.cpp or PyTorch, on your own hardware.

## Features

- **Typed answers**: an answer is held to the JSON Schema of the East type asked for as it is written, then strictly decoded
- **Text and batches**: one conversation, or several at once
- **Scoring**: the log-probability of each token of a conversation
- **Fine-tuning**: LoRA adapters from typed examples, or from a reward written in East
- **Two runtimes**: the same program on llama.cpp and PyTorch; an adapter trained on PyTorch loads on both

## Installation

```bash
npm install @elaraai/east-llm @elaraai/east @elaraai/east-node-std @elaraai/east-py-datascience
```

This package is the types and declarations. What runs a model is a runtime:

| Runtime | Package | Runs |
|---|---|---|
| Python | [`elaraai-east-py-llm[torch]`](https://pypi.org/project/elaraai-east-py-llm/) | everything, on PyTorch |
| C | [`@elaraai/east-c-llm`](https://www.npmjs.com/package/@elaraai/east-c-llm) beside `@elaraai/east-c-cli` | inference and scoring, on llama.cpp |

A model is a GGUF file in the directory `EAST_LLM_MODEL_DIR` names on the machine that runs the program. The C runtime runs what llama.cpp does. The Python one runs [a shorter list](https://github.com/elaraai/east-workspace/tree/main/libs/east-py/packages/east-py-llm#models), which its tests hold to llama.cpp, and refuses the rest by name.

## Quick Start

```ts
// From test/inference.examples.ts, which also has the config, INFER_CFG_64
import { ArrayType, BooleanType, East, IntegerType, StringType, StructType, none, variant } from "@elaraai/east";
import { LLM } from "@elaraai/east-llm";

const TinyAnswerType = StructType({
    ok: BooleanType,
    score: IntegerType,
});

const typedAnswer = East.function([StringType], BooleanType, ($, ggufPath) => {
    const model = $.const({
        id: "tiny-llama-ci",
        gguf_path: ggufPath,
        sha256: none,
        chat_protocol: variant("chatml", null),
    }, LLM.Types.BaseModelRefType);
    const msgs = $.const([
        variant("user", "Return JSON"),
    ], ArrayType(LLM.Types.MessageType));
    const cfg = $.const(INFER_CFG_64, LLM.Types.InferConfigType);

    const typed = $.const(LLM.generateTyped(TinyAnswerType, model, none, msgs, cfg));
    const batchTyped = $.const(LLM.generateBatchTyped(TinyAnswerType, model, none, [msgs], cfg));
    return typed.value.match({ some: () => true, none: () => false })
        .and(() => typed.parse_error.match({ some: () => false, none: () => true }))
        .and(() => batchTyped.size().equal(1n))
        .and(() => batchTyped.get(0n).value.match({ some: () => true, none: () => false }));
});
```

`value` is the answer, or `none` with `parse_error` and `parse_pointer` saying what was wrong and where, as when it ran out of tokens part way.

## Functions

| Function | What it does | Runtimes |
|---|---|---|
| `LLM.info` | What a model is, and the devices found | both |
| `LLM.generate`, `LLM.generateBatch` | Text from a conversation, or from several | both |
| `LLM.generateTyped`, `LLM.generateBatchTyped` | A value of an East type | both |
| `LLM.scoreLogprobs` | The log-probability of each token | both |
| `LLM.sft` | An adapter from examples with known answers | Python |
| `LLM.grpo` | An adapter from a reward written in East | Python |
| `LLM.exportGgufLora` | The same adapter at another scale | Python |

## Development

`make build`, `make test`, `make lint` from `libs/east-llm`. See [`MAKEFILE_TARGETS.md`](../../../../docs/conventions/MAKEFILE_TARGETS.md) for the full target list.

## Documentation

- [STANDARDS.md](STANDARDS.md) — mandatory dev standards
- [CONTRIBUTING.md](CONTRIBUTING.md) — contributing + CLA
- [LICENSE.md](LICENSE.md) — license

## License

Dual-licensed: AGPL-3.0 for open source use, or a commercial license from Elara AI Pty Ltd (support@elara.ai). See [LICENSE.md](LICENSE.md). The two runtimes are BSL 1.1.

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
