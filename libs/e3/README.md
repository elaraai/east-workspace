# East Execution Engine (e3)

e3 is an automated, durable execution engine for [East](https://github.com/elaraai/east-workspace/tree/main/libs/east) programs with cross-language runtime support.

## Packages

| Package | Description | npm | License |
|---------|-------------|-----|---------|
| [`@elaraai/e3`](packages/e3/) | SDK for authoring e3 packages | [![npm](https://img.shields.io/npm/v/@elaraai/e3)](https://www.npmjs.com/package/@elaraai/e3) | [![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](packages/e3/LICENSE.md) |
| [`@elaraai/e3-types`](packages/e3-types/) | Shared type definitions | [![npm](https://img.shields.io/npm/v/@elaraai/e3-types)](https://www.npmjs.com/package/@elaraai/e3-types) | [![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](packages/e3-types/LICENSE.md) |
| [`@elaraai/e3-core`](packages/e3-core/) | Core library (like libgit2 for git) | [![npm](https://img.shields.io/npm/v/@elaraai/e3-core)](https://www.npmjs.com/package/@elaraai/e3-core) | [![License](https://img.shields.io/badge/license-BSL--1.1-orange.svg)](packages/e3-core/LICENSE.md) |
| [`@elaraai/e3-cli`](packages/e3-cli/) | Command-line interface | [![npm](https://img.shields.io/npm/v/@elaraai/e3-cli)](https://www.npmjs.com/package/@elaraai/e3-cli) | [![License](https://img.shields.io/badge/license-BSL--1.1-orange.svg)](packages/e3-cli/LICENSE.md) |
| [`@elaraai/e3-api-client`](packages/e3-api-client/) | HTTP client for remote repositories | [![npm](https://img.shields.io/npm/v/@elaraai/e3-api-client)](https://www.npmjs.com/package/@elaraai/e3-api-client) | [![License](https://img.shields.io/badge/license-BSL--1.1-orange.svg)](packages/e3-api-client/LICENSE.md) |
| [`@elaraai/e3-api-server`](packages/e3-api-server/) | HTTP server for remote access | [![npm](https://img.shields.io/npm/v/@elaraai/e3-api-server)](https://www.npmjs.com/package/@elaraai/e3-api-server) | [![License](https://img.shields.io/badge/license-BSL--1.1-orange.svg)](packages/e3-api-server/LICENSE.md) |

## Features

- **Content-Addressable Storage** - Git-like object store with automatic deduplication
- **Automatic Memoization** - Cache results based on function IR and arguments
- **Durable Execution** - Tasks are queued and executed to completion
- **Real-time Monitoring** - Stream logs from running tasks
- **Type-Safe RPC** - Beast2 binary encoding for efficient data transfer
- **Local or Remote** - Same CLI commands work with local paths or HTTP URLs

## Quick Start

```bash
# Create repository
e3 repo create .

# Import a package and deploy to workspace
e3 package import . ./my-package.zip
e3 workspace create . dev
e3 workspace deploy . dev my-package@1.0.0

# Run tasks
e3 dataflow run . dev

# Watch logs in real-time
e3 task logs . dev.my-task --follow

# Get result
e3 dataset get . dev.my-task
```

## Repository Structure

```
my-repo/                      # e3 repository directory
├── repository.beast2         # The release that last wrote it, and the upgrades it has had
├── metadata.beast2           # Its name and status
├── objects/                  # Content-addressable storage
│   └── ab/cd1234...beast2    # IR, values, segments, manifests, commits
├── packages/                 # Package refs
├── workspaces/               # Each workspace's state, dataset refs, manual load jobs (`loads/`), and latest run's state
├── dataflows/                # Each workspace's runs
├── executions/               # Execution records and logs: the execution cache
├── adoptions/                # The manifest each adopted delivery became
├── locks/                    # Locks and their holders
├── envs/                     # Built environments, a cache
└── tmp/                      # Scratch directories and staged uploads
```

Every file but a log is an East value in beast2. gc keeps each workspace's
recent runs and the executions its current state is served from, and removes
the rest of the history with the objects only it kept. A newer e3 upgrades a
repository an older one wrote in place when it first opens it, so its records
keep their states and histories.

## Documentation

- [User guide](USAGE.md): the SDK, the CLI and setting up a project.
- [How runs work](docs/HOW_RUNS_WORK.md): how a run stores and moves large collections, splits and schedules its work, and where records and functions fit.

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

This project uses multiple licenses:

| Package | License |
|---------|---------|
| `@elaraai/e3` | Dual AGPL-3.0 / Commercial |
| `@elaraai/e3-types` | Dual AGPL-3.0 / Commercial |
| `@elaraai/e3-core` | BSL 1.1 |
| `@elaraai/e3-cli` | BSL 1.1 |
| `@elaraai/e3-api-client` | BSL 1.1 |
| `@elaraai/e3-api-server` | BSL 1.1 |

**BSL 1.1 (Business Source License):**
- Non-production use (evaluation, testing, development) is free
- Production use by or on behalf of for-profit entities requires a commercial license
- Code becomes AGPL-3.0 four years after each release

See [LICENSE.md](LICENSE.md) for full details.

**Commercial licensing:** support@elara.ai

## Contributing

We welcome contributions! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for details.

Contributors must sign our [CLA](CLA.md) before we can accept pull requests.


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

- **[e3 — East Execution Engine](https://github.com/elaraai/east-workspace/tree/main/libs/e3)**: Durable execution engine for running East pipelines at scale. Git-like content-addressable storage, automatic memoization, reactive dataflow, real-time monitoring.
  - [@elaraai/e3](https://www.npmjs.com/package/@elaraai/e3): SDK for authoring e3 packages with typed tasks and pipelines
  - [@elaraai/e3-core](https://www.npmjs.com/package/@elaraai/e3-core): Object store, dataflow orchestrator, execution state
  - [@elaraai/e3-types](https://www.npmjs.com/package/@elaraai/e3-types): Shared type definitions for e3 packages
  - [@elaraai/e3-cli](https://www.npmjs.com/package/@elaraai/e3-cli): `e3 repo`, `e3 package`, `e3 workspace`, `e3 dataflow run`, `e3 watch`, `e3 task logs` commands
  - [@elaraai/e3-api-client](https://www.npmjs.com/package/@elaraai/e3-api-client): HTTP client for remote e3 repositories
  - [@elaraai/e3-api-server](https://www.npmjs.com/package/@elaraai/e3-api-server): REST API server for e3 repositories
  - [@elaraai/e3-api-tests](https://www.npmjs.com/package/@elaraai/e3-api-tests): Shared API compliance test suites

## Links

- [East Language](https://github.com/elaraai/east-workspace/tree/main/libs/east)
- [East Python Runtime](https://github.com/elaraai/east-workspace/tree/main/libs/east-py)
- [Elara AI](https://elaraai.com/)
- [Issues](https://github.com/elaraai/east-workspace/issues)
- support@elara.ai

## About Elara

East is developed by [Elara AI Pty Ltd](https://elaraai.com/), an AI-powered platform that creates economic digital twins of businesses that optimize performance. Elara combines business objectives, decisions and data to help organizations make data-driven decisions across operations, purchasing, sales and customer engagement, and project and investment planning. East powers the computational layer of Elara solutions, enabling the expression of complex business logic and data in a simple, type-safe and portable language.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/)*
