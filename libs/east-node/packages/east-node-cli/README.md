# East Node CLI

> Command-line interface for running East IR programs with Node.js

[![License](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE.md)
[![Node Version](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org)

**East Node CLI** provides a command-line interface for executing compiled [East](https://github.com/elaraai/east-workspace/tree/main/libs/east) IR programs using Node.js platform implementations.

## Installation

```bash
# Install the CLI
npm install -g @elaraai/east-node-cli

# Install platform packages (required)
npm install @elaraai/east-node-std
npm install @elaraai/east-node-io  # if using I/O functions
```

## Usage

### Running Programs

```bash
# Run with standard platform
east-node run ./program.beast2 -p @elaraai/east-node-std

# Run with multiple platforms
east-node run ./db-query.beast2 \
    -p @elaraai/east-node-std \
    -p @elaraai/east-node-io

# Run with input files
east-node run ./transform.beast2 \
    -p @elaraai/east-node-std \
    -i input.json \
    -i config.east

# Run with output file
east-node run ./process.beast2 \
    -p @elaraai/east-node-std \
    -i input.beast2 \
    -o result.json

# Verbose mode
east-node run ./program.beast2 -p @elaraai/east-node-std -v
```

### Running a unit (`exec`)

`east-node exec <unit.beast2>` is the command e3 runs: the machine-facing twin
of `run`. The unit file names the work — a program to run over its inputs,
the parts of an output to merge, a delivered collection to take in, or stored
collections to patch — with the platforms, the threads the runner
may use, the output's kind (a value the program returns, or an array, set,
dict, changes or fold it emits into), and where to write the output and a typed
result: the outcome (`ok`, `failed` with the message and its source
locations, `conflict` for a patch whose operations its base refuses, or
`refused` for one whose delta says why its write is not to be made), the
peak memory, and for each step the time spent loading, compiling, executing
and writing. Paths in a unit may be relative to its file, so a unit and the
files it names replay wherever they are moved together. A run unit says how its
inputs are read (`decode`, see [How Inputs Are Read](#how-inputs-are-read)). It
exits 0 when the outcome is `ok`, 1 when it is `failed`, and 4 when it is
`conflict` or `refused`, and writes any but `ok` to stderr too:
`Error: <message>`, `Conflict: job <n>: <message>` naming the patch job, or
`Refused: <case>: <message>` naming the delta's case, then a line
`  at <file>:<line>:<column>` for each source location. A unit it cannot read,
or a result it cannot write, leaves no result, and exits 2. `-v`
prints where the time went and the peak memory.

A unit may name several of these, its **steps**, done in order in the one
process: a later step reads by path what an earlier one wrote, an input several
programs read is opened once, and the first step that does not end `ok` ends the
unit.

An array, a set and a dict are each written as the one manifest directory
`<dir>/0.beast2`, the empty one when nothing was emitted. A set's or a dict's
entries may be emitted in any order: they are sorted within a fixed share of
memory, and what is past it is kept as sorted runs in `<dir>.runs/`, at most 32
of them read at once as they are merged, and removed. Changes are written as a
dict is, and are of any length, where an element of any other output that is a
collection is at most 64 MiB.

A **patch** unit changes stored Sets and Dicts, a job each: a job names the
collection's manifest, the operations by key — what a patch of the collection
holds, or with a fold function a Dict of the changes it takes — and where the
result's manifest goes. The operations are a file's, or an arm of a **delta**:
the changes to many collections that one program emitted into one Dict, of which
a job takes an arm, one source's changes of it, or the sum of every source's;
every change of a delta must be some job's. A job reads only the segments its
operations land in, so
its host may leave every other segment out, and it writes the result's manifest
and only the segments it made; one with nothing to apply writes nothing, and the
result says so. It names no platforms. east-c and east-py run
the same unit to the same bytes.

### Exiting with the Parent

With `--exit-with-parent` on its command line (`run` and `exec`) the runner
watches its stdin from a worker thread, reading it through a socket on the
worker's own event loop, and kills its own process as soon as stdin ends,
closes or cannot be read. A parent that spawns the runner with a stdin pipe
it never writes to — as e3 does — takes the runner down with it when it dies,
even while the body is computing. The watcher never blocks in a read, so it
never holds up the runner's own exit. The runner opens `process.stdin` before
the watcher reads, so it keeps full use of its stdin over any pipe — on
Windows a read pending on a synchronous pipe holds the pipe's file-object
lock, and opening stdin after it (as the first import of `node:process` does)
would otherwise wait until the parent is gone. Without the flag, stdin is left
alone.

```bash
east-node run ./task.beast2 --exit-with-parent -p @elaraai/east-node-std -o out.beast2
```

### Version Information

```bash
# Show CLI version
east-node version

# Show CLI and platform versions
east-node version -p @elaraai/east-node-std -p @elaraai/east-node-io
```

### Transpiling IR to TypeScript

```bash
# Print an IR program as East.function builder source
east-node transpile ./program.beast2 -o program.ts

# Every IR file in a directory, plus the IR each printed module builds
# back — the round-trip check
east-node transpile ./ir/ -o ./ts/ --rebuild ./rebuilt/
```

The printed module imports `@elaraai/east` and rebuilds the same IR
(equal under `east-c ir normalize`): the `$`-forms for statements,
expression methods and `East.value(..., T)` constructions for values.
Builtins the TypeScript surface has no spelling for print through
`East.builtin(...)`. `east-py transpile` is the python twin; the two
printers and the cross-language sweep are described in
`docs/conventions/EAST_CODEGEN.md`.

### Exporting functions for another language

```bash
# Write a module's `eastFunctions` export as a function manifest that a python
# package (or another TypeScript package) imports with East.import_function /
# East.importFunction; -p names the platform packages implementing any
# platform calls the functions make
east-node export-functions dist/pricing.js -o pricing.functions.beast2 -p @elaraai/east-node-std
```

## CLI Reference

### `east-node run`

Execute an East IR program.

```
east-node run <ir_file> [options]

Arguments:
  ir_file                    Path to IR file (.beast2, .beast, .east, or .json)

Options:
  -p, --package <package>    Platform package to load (can be repeated)
  -i, --input <file>         Input data file (can be repeated)
  -o, --output <file>        Output file path for result
  --decode <mode>            How collection inputs are read: lazy (the default) or whole
  -v, --verbose              Enable verbose output
  --exit-with-parent         Exit as soon as stdin reaches end of file — for a parent
                             that holds a stdin pipe it never writes to
  -h, --help                 Display help
```

### `east-node exec`

Execute a unit, the runner protocol (see [Running a unit](#running-a-unit-exec)).

```
east-node exec <unit> [options]

Arguments:
  unit                       The unit file (.beast2); relative paths in it are relative to its directory

Options:
  -v, --verbose              Print each input's account, where the time went and the peak memory
  --exit-with-parent         Exit as soon as stdin reaches end of file
```

### `east-node transpile`

Print an East IR program as TypeScript `East.function` builder source.

```
east-node transpile <input> [options]

Arguments:
  input                      Path to an IR file (.beast2, .beast, .east, or .json), or a directory of them

Options:
  -o, --output <path>        Write the module here (a directory when <input> is one; default: stdout)
  --name <name>              The module-level export bound to the rebuilt function (default: main)
  --import-from <specifier>  The module the printed source imports East from (default: @elaraai/east)
  --rebuild <path>           Import the printed module and write the IR it builds here
                             (.beast2 or .json; a directory in directory mode)
```

### `east-node export-functions`

Write a module's `eastFunctions` export (name → `East.function` result) as a function manifest.

```
east-node export-functions <module> -o <file> [options]
east-node export-functions <module> --batch <file> [--name <name>] [--package-version <version>]

Arguments:
  module                       Path to the built module exporting `eastFunctions`

Options:
  -o, --output <file>          The manifest to write (.beast2)
  --batch <file>               Write several manifests from one import of the module: a beast2
                               batch (FunctionExportBatchType), each entry its own output, -p
                               packages and --only functions; the entries run in order, the first
                               that fails ending the export
  -p, --package <package...>   Platform packages implementing the functions' platform calls
                               (every dependency must be provided by one; recorded as its provider)
  --name <name>                The package name importers use (default: the module file's stem)
  --package-version <version>  The version recorded in the manifest (default: 0.0.0)
  --only <name...>             Export only these functions of `eastFunctions` (default: all)
```

### `east-node version`

Show version information.

```
east-node version [options]

Options:
  -p, --package <package>    Platform package to check (can be repeated)
```

## Supported File Formats

| Extension | Format |
|-----------|--------|
| `.beast2`, `.beast` | Binary East format |
| `.east` | Text East format |
| `.json` | JSON format |

## How Inputs Are Read

Indexed `.beast2` collection inputs (Array/Set/Dict) open **lazily**, whatever
they weigh: size, iteration and keyed reads are served from the blob's segment
index with O(segment) decoded memory, and any other operation transparently
decodes the whole value once. A loop holds only the segment it walks. Keyed
reads keep the segments they decode, up to 256 MiB of decoded weight per input
(`EAST_PAGED_CACHE_BYTES`; `1` keeps one segment), and reads in key order keep
about two, where none lands more than two segments past the last.
`--decode whole` decodes every input before the program runs instead, which
suits a program that reads at random across more than that, or loops over an
input more than once: lazily, a read beyond the segments the pager keeps
decodes its segment again. `exec` reads the same choice from its unit's
`decode`, and east-c and east-py take it alike. Semantics are identical either
way: it is a memory and time choice, not a behavior toggle.

```bash
east-node run ./lookup.beast2 -p @elaraai/east-node-std -i table.beast2 --decode whole
```

With `-v` the runner says how each input opened, what a lazy input's reads came
to, and what an input decoded whole holds in memory — the growth in resident
memory across its decode, beside what it weighs on disk, since a nested
collection decodes at many times that. A lazy input's reads come to the
segments they decoded of its segments and the fences they probed, and the bytes
they read; when an operation the pager cannot serve decoded it whole, to the
resident memory that added; and when they decoded segments again, to how many
decodes of how many segments, since decoding the input whole would decode each
once. east-c and east-py say each in the same words, but for the bytes read.

A collection input may also be a manifest directory, the form e3 stages a
stored collection in: the input file holds a manifest, and each segment it
names is a standalone blob in `<file>.segments/<sha256>.beast2`. It opens
over those files — lazily, a read opening only the segments it reaches, or
whole — and weighs its segments in the `-v` account.

Inputs open **frozen** — a frozen value cannot be mutated, and a frozen
collection compares by value — so a lazy open serves every element shape but
one that carries a `Ref` or a function, whose identity a fresh decode of each
segment would lose; that shape decodes whole. The same rule applies in the
east-c and east-py runners.

## Platform Packages

Platform packages provide the runtime implementations for East platform functions:

- **[@elaraai/east-node-std](https://www.npmjs.com/package/@elaraai/east-node-std)** - Standard platform (console, filesystem, crypto, time, etc.)
- **[@elaraai/east-node-io](https://www.npmjs.com/package/@elaraai/east-node-io)** - I/O platform (SQL, S3, FTP, Redis, MongoDB, etc.)

## Creating Platform Packages

Any npm package can provide platform functions by following this convention:

1. Export a `./platform` subpath that default-exports `PlatformFunction[]`
2. Export `./package.json` for version discovery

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

Dual-licensed:
- **Open Source**: [AGPL-3.0](LICENSE.md) - Free for open source use
- **Commercial**: Available for proprietary use - contact support@elara.ai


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

- **Website**: [https://elaraai.com/](https://elaraai.com/)
- **East Repository**: [https://github.com/elaraai/east-workspace/tree/main/libs/east](https://github.com/elaraai/east-workspace/tree/main/libs/east)
- **Issues**: [https://github.com/elaraai/east-workspace/issues](https://github.com/elaraai/east-workspace/issues)
- **Email**: support@elara.ai

## About Elara

East is developed by [Elara AI Pty Ltd](https://elaraai.com/), an AI-powered platform that creates economic digital twins of businesses that optimize performance. Elara combines business objectives, decisions and data to help organizations make data-driven decisions across operations, purchasing, sales and customer engagement, and project and investment planning. East powers the computational layer of Elara solutions, enabling the expression of complex business logic and data in a simple, type-safe and portable language.

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/).*

---

*Developed by [Elara AI Pty Ltd](https://elaraai.com/)*
