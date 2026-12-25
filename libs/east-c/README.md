# East-C

C runtime for the [East](https://github.com/elaraai/east-workspace/tree/main/libs/east) programming language.

East-C executes compiled East IR programs natively, providing a high-performance alternative to the TypeScript and Python runtimes. It implements the full East type system, tree-walking interpreter, builtin operations, and serialization formats in portable C11.

## Features

- **C11 standard** — portable across Linux, macOS, and other POSIX systems
- **Reference counting with cycle collector** — CPython-style trial-deletion GC for deterministic memory management
- **Tree-walking interpreter** — faithfully executes East IR without code generation
- **Full serialization** — Beast2, JSON, CSV, and East text formats
- **Standard platform** — console, filesystem, path, crypto, time, random, fetch, and test functions
- **CLI** — run East IR programs from the command line with `east-c run`

## Build & Test

Requires CMake 3.16+ and a C11 compiler.

```bash
make build    # Build all packages
make test     # Run unit tests (ctest)
make clean    # Remove build directory
```

Or manually:

```bash
mkdir build && cd build && cmake .. && make -j$(nproc)
ctest --output-on-failure
```

## Compliance Tests

IR JSON test files are exported from the TypeScript [east](https://github.com/elaraai/east-workspace/tree/main/libs/east) project.

```bash
# Generate IR files, into the checkout's tmp/east-test-ir (the root paths.mk):
make -C ../east test-export

# Run all compliance tests:
make test-east-c

# Run a single compliance test:
./build/packages/east-c/test_compliance ../../tmp/east-test-ir/Array.json

# Run memory leak checks (ASAN):
make leak-check
```

## CLI Usage

```bash
# Run an East IR program:
east-c run program.json -p std -o output.beast2

# Show version info:
east-c version
```

Install to `~/.local/bin`:

```bash
make install-cli
```

## Inputs east-c trusts and inputs it does not

Data that east-c's codecs read (Beast2, JSON, CSV and East text) is validated as it is decoded, and may come from anywhere: a value that does not fit its type, or a blob that is damaged, is refused with an error. A program (East IR) is different. It is produced by East's compilers and runs as a native program does, so east-c checks its structure when it loads and compiles it, but it does not guard against a program written to misbehave. Load IR only from a source you would run code from.

- Every decoder bounds how deeply a value it reads may nest. A value a program builds can nest as deeply as the program makes it, and comparing, printing or releasing such a value uses stack in proportion to its depth.
- A decoded String's bytes are kept as they arrive: a decoder does not check that they are UTF-8, where TypeScript replaces malformed sequences as it decodes, so such a string can count, compare and print differently from TypeScript's. Every string builtin is safe on such bytes.

## Project Structure

| Package | Description |
|---------|-------------|
| `packages/east-c` | Core runtime — types, values, IR, compiler, builtins, serialization |
| `packages/east-c-std` | Standard platform functions — console, fs, path, crypto, time, random, fetch, test |
| `packages/east-c-datascience` | east-py-datascience's platform functions on this runtime — Google OR-Tools (CP-SAT, routing, LP/MIP with exact duals, graph algorithms), XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC (native NUTS/HMC), MADS (NOMAD 4, LGPL-3.0 shared library), Optuna (native Parzen-window TPE), and the neural networks stated as data on libtorch — as libraries the runner opens at run time, published as `@elaraai/east-c-datascience` beside the runner (built with `-DEAST_C_DATASCIENCE=ON`); see its README |
| `packages/east-c-llm` | `@elaraai/east-llm`'s inference functions on llama.cpp, a library the runner opens in the same way, published as `@elaraai/east-c-llm` (built with `-DEAST_C_LLM=ON`); see its README |
| `packages/east-c-cli` | Command-line interface for running East IR programs |

## Claude Code plugin

The East ecosystem also ships a [Claude Code](https://claude.com/claude-code) plugin — East language skills, example search, and preemptive diagnostics for East code — installed separately from the `elaraai` marketplace:

```text
# Inside Claude Code
/plugin marketplace add elaraai/east-workspace
/plugin install east@elaraai
```

```bash
# From a terminal
claude plugin marketplace add elaraai/east-workspace
claude plugin install east@elaraai
```

## License

This project is licensed under the [Business Source License 1.1](LICENSE.md).

For commercial licensing, contact support@elara.ai.

## Contributing

We welcome contributions! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for details.

**Note**: Contributors must sign our [CLA](CLA.md) before we can accept pull requests. This allows us to offer commercial licenses while keeping the project open source.

### Ecosystem

- **[East](https://github.com/elaraai/east-workspace/tree/main/libs/east)**: Statically typed, expression-based language with serializable IR. Run portable logic across TypeScript, Python, C, and other runtimes.
  - [@elaraai/east](https://www.npmjs.com/package/@elaraai/east): Core language SDK with type system, expressions, and reference JS compiler

- **[East Node](https://github.com/elaraai/east-workspace/tree/main/libs/east-node)**: Node.js platform functions for I/O, databases, and system operations.
  - [@elaraai/east-node-std](https://www.npmjs.com/package/@elaraai/east-node-std): Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [@elaraai/east-node-io](https://www.npmjs.com/package/@elaraai/east-node-io): SQLite, PostgreSQL, MySQL, MongoDB, Redis, S3, FTP, SFTP, XLSX, XML, compression
  - [@elaraai/east-node-cli](https://www.npmjs.com/package/@elaraai/east-node-cli): CLI for running East IR programs in Node.js

- **[East C](https://github.com/elaraai/east-workspace/tree/main/libs/east-c)**: C11 native runtime for executing East IR. Distributed via npm (launcher + per-platform optional dependencies) and as tarballs on each GitHub Release.
  - [@elaraai/east-c-cli](https://www.npmjs.com/package/@elaraai/east-c-cli): npm launcher — installs the matching native binary as an optional dependency
  - `east-c`: Core runtime — type system, IR interpreter, builtins, serialization (Beast2, JSON, CSV, East text)
  - `east-c-std`: Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - `east-c-cli`: CLI for running East IR programs natively

- **[East Python](https://github.com/elaraai/east-workspace/tree/main/libs/east-py)**: Python runtime, standard platform, I/O, and data-science platform functions. Published to PyPI.
  - [east-py](https://pypi.org/project/east-py/): Core Python runtime — type system, IR compiler, 212+ builtins, Cython-accelerated hot paths
  - [east-py-std](https://pypi.org/project/east-py-std/): Console, FileSystem, Fetch, Crypto, Time, Path, Random
  - [east-py-io](https://pypi.org/project/east-py-io/): SQLite, PostgreSQL, MySQL, MongoDB, Redis, S3, FTP, SFTP, XLSX, XML, compression
  - [east-py-cli](https://pypi.org/project/east-py-cli/): CLI for running East IR programs in Python
  - [east-py-datascience](https://pypi.org/project/east-py-datascience/) (PyPI) + [@elaraai/east-py-datascience](https://www.npmjs.com/package/@elaraai/east-py-datascience) (npm): Optimization (GoogleOR, MADS, Optuna, Scipy), ML (XGBoost, LightGBM, GP, Sklearn, neural networks as data run by torch or east-c), Bayesian inference (PyMC), and causal inference (Causal)

- **[East LLM](https://github.com/elaraai/east-workspace/tree/main/libs/east-llm)**: Language models from East programs, on your own hardware: typed answers, scoring and LoRA fine-tuning.
  - [@elaraai/east-llm](https://www.npmjs.com/package/@elaraai/east-llm): The East types and `LLM.*` functions
  - [elaraai-east-py-llm](https://pypi.org/project/elaraai-east-py-llm/): Inference and fine-tuning on PyTorch
  - [@elaraai/east-c-llm](https://www.npmjs.com/package/@elaraai/east-c-llm): Inference on llama.cpp

- **[East UI](https://github.com/elaraai/east-workspace/tree/main/libs/east-ui)**: Typed UI component definitions and React renderer, plus VS Code preview.
  - [@elaraai/east-ui](https://www.npmjs.com/package/@elaraai/east-ui): 50+ typed UI components for layouts, forms, charts, tables, overlays
  - [@elaraai/east-ui-components](https://www.npmjs.com/package/@elaraai/east-ui-components): React renderer with Chakra UI v3 styling
  - [@elaraai/e3-ui](https://www.npmjs.com/package/@elaraai/e3-ui): e3 + UI bridge — Data bindings, `e3.ui()` task, manifest
  - [@elaraai/e3-ui-components](https://www.npmjs.com/package/@elaraai/e3-ui-components): React Query hooks and preview components for the e3 API

- **[e3 — East Execution Engine](https://github.com/elaraai/east-workspace/tree/main/libs/e3)**: Durable execution engine for running East pipelines at scale. Git-like content-addressable storage, automatic memoization, reactive dataflow, real-time monitoring.
  - [@elaraai/e3](https://www.npmjs.com/package/@elaraai/e3): SDK for authoring e3 packages with typed tasks and pipelines
  - [@elaraai/e3-core](https://www.npmjs.com/package/@elaraai/e3-core): Object store, dataflow orchestrator, execution state
  - [@elaraai/e3-types](https://www.npmjs.com/package/@elaraai/e3-types): Shared type definitions for e3 packages
  - [@elaraai/e3-cli](https://www.npmjs.com/package/@elaraai/e3-cli): `e3 repo`, `e3 package`, `e3 workspace`, `e3 dataflow run`, `e3 watch`, `e3 task logs` commands
  - [@elaraai/e3-api-client](https://www.npmjs.com/package/@elaraai/e3-api-client): HTTP client for remote e3 repositories
  - [@elaraai/e3-api-server](https://www.npmjs.com/package/@elaraai/e3-api-server): REST API server for e3 repositories
  - [@elaraai/e3-api-tests](https://www.npmjs.com/package/@elaraai/e3-api-tests): Shared API compliance test suites

## Links

- **Website**: [https://elaraai.com/](https://elaraai.com/)
- **Repository**: [https://github.com/elaraai/east-workspace/tree/main/libs/east](https://github.com/elaraai/east-workspace/tree/main/libs/east)
- **Issues**: [https://github.com/elaraai/east-workspace/issues](https://github.com/elaraai/east-workspace/issues)
- **Email**: support@elara.ai

## About Elara

East is developed by [Elara AI Pty Ltd](https://elaraai.com/), an AI-powered platform that creates economic digital twins of businesses that optimize performance. Elara combines business objectives, decisions and data to help organizations make data-driven decisions across operations, purchasing, sales and customer engagement, and project and investment planning. East powers the computational layer of Elara solutions, enabling the expression of complex business logic and data in a simple, type-safe and portable language.

