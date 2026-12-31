# east-c-cli

> Command-line runner for east-c — execute compiled East IR natively from the terminal

[![License](https://img.shields.io/badge/license-BUSL--1.1-orange.svg)](LICENSE.md)

**east-c-cli** is the command-line entry point for the C runtime. It links against [`east-c`](../east-c) (core) and [`east-c-std`](../east-c-std) (standard platform) to execute East IR programs.

## Build

Requires CMake 3.24+ and a C11 compiler.

```bash
make build    # From libs/east-c/
make test
make clean
```

See [`docs/conventions/MAKEFILE_TARGETS.md`](../../../../docs/conventions/MAKEFILE_TARGETS.md).

## Usage

```bash
# Run a Beast2-encoded IR file
./build/packages/east-c-cli/east-c run program.beast2

# Run a JSON-encoded IR file
./build/packages/east-c-cli/east-c run program.json

# With arguments
./build/packages/east-c-cli/east-c run program.beast2 --input '"hello"'
```

The CLI carries the standard platform (`-p east-c-std`, or `std`). The data-science platform — OR-Tools, XGBoost and the neural networks on libtorch — is a package the binary opens at run time (`-p east-c-datascience`, or `datascience`): the npm package `@elaraai/east-c-datascience`, installed beside `@elaraai/east-c-cli`, which the launcher points the binary at; a binary run without the launcher finds it through `EAST_C_PACKAGE_PATH`, beside itself in a flat `node_modules`, or under `/usr/local/lib/east-c` (`src/package_loader.c`). `east-c version -p east-c-datascience` says whether it is installed, where, and with which libtorch. The binary exports the runtime for such packages, so they link none of it.

### Running a unit (`exec`)

`east-c exec <unit.beast2>` is the command e3 runs: the machine-facing twin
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
inputs are read (`decode`, below). It exits 0 when the outcome is `ok`, 1 when
it is `failed`, and 4 when it is `conflict` or `refused`, and writes any but `ok`
to stderr too: `Error: <message>`, `Conflict: job <n>: <message>` naming the
patch job, or `Refused: <case>: <message>` naming the delta's case, then a line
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
operations land in, so its host may leave every other segment out, checks each
against the hash it is named by, and writes the result's manifest and only the
segments it made; one with nothing to apply writes nothing, and the result says
so. A unit that only patches names no platforms. east-node and east-py run the
same unit to the same bytes; east-py's is this one (`east_unit_patch`,
`east/unit.h`).

### How inputs are read

A collection input opens lazily, whatever it weighs: an indexed beast2 file is
mapped, and a read decodes only the segments it reaches — its size, a keyed
read and the `$.for` loop decode a segment at a time, and an operation the
pager cannot serve decodes the input whole, once, when it first needs it. A
loop holds only the segment it walks. Keyed reads keep the segments they
decode, up to 256 MiB of decoded weight per input (`EAST_PAGED_CACHE_BYTES`;
`1` keeps one segment), and reads in key order keep about two, where none lands
more than two segments past the last.
`--decode whole` decodes every input before the program runs instead, which
suits a program that reads at random across more than that, or loops over an
input more than once: lazily, a read beyond the segments the pager keeps
decodes its segment again. `exec` reads the same choice from its unit's
`decode`. A value that is not a collection, and a collection whose elements
hold a Ref or a function, is decoded whole either way.

```bash
east-c run task.beast2 -i rows.beast2 --decode whole -o out.beast2
```

With `-v` the runner says how each input opened, and what reading it came to:
the segments a lazy input decoded, or what an input decoded whole holds in
memory — the growth in resident memory across its decode, beside the size it
weighs on disk, since a nested collection decodes at many times that size.
Reads that decode segments again are said to, with what decoding the input
whole would do instead.

A collection input may also be a manifest directory, the form e3 stages a
stored collection in: the input file holds a manifest, and each segment it
names is a standalone blob in `<file>.segments/<sha256>.beast2`. It opens
over those files — lazily, a read opening only the segments it reaches, or
whole — and weighs its segments in the `-v` account.

### Exiting with the parent

With `--exit-with-parent` on its command line (any command, anywhere among
the arguments) the runner watches its stdin on a thread of its own and exits
with status 1 as soon as a read returns end of file or fails. A parent that
spawns the runner with a stdin pipe it never writes to — as e3 does — takes
the runner down with it when it dies, even while the body is computing.
Without the flag, stdin is left alone.

```bash
east-c run task.beast2 --exit-with-parent -o out.beast2
```

On Windows the watcher reads a synchronous pipe or an overlapped one. Hand it
an overlapped pipe — `FILE_FLAG_OVERLAPPED`, or Node's stdio `'overlapped'`,
as e3 does: a read pending on a synchronous pipe holds the pipe's file-object
lock, so any other use of stdin in the runner would wait until the parent is
gone.

### Profiling

```bash
east-c run task.beast2 -i rows.beast2 --profile
east-c exec unit.beast2 --profile
EAST_PROFILE=1 EAST_PROFILE_INTERVAL=300 east-c exec unit.beast2
```

prints, after the work (and after a failure's error), every East function
and platform function it called, by self time, with its call count, its
total time, and where it is: the name of the Let it was bound to when the
IR has one, its definition site, and — when that differs — the site of the
first call that reached it, which is what tells apart helpers a builder
lowered to calls at their call sites. A platform function is an entry of
its own, named after it and placed by the call that reached it, so the time
spent inside it is not its caller's self time. So is a lazily read input's
decoding: each segment its reads decode, and its whole decode when an
operation the pager cannot serve needs one, is a call of one entry named
after the input as `-v` names it (`input 1`), placed by the first read that
decoded. Keyed reads at random beyond the segments the pager keeps
(`EAST_PAGED_CACHE_BYTES`), or a scan repeated, show there; the reading
function's total time keeps those decodes, and its self time does not.

A host that runs a platform function in its own runtime — east-py's python
functions — reports what each call spent on the bridge
(`east_profile_platform_note`), and the entry then carries a line of its own
under it: the time converting the arguments into the host's values, the time
converting the result back, and the element-level crossings its body made
(each element read from or written to an East collection through the host).
east-c's own platform functions cross no bridge and print none.

`EAST_PROFILE` set to anything but `0` profiles without the flag, which is
how a task run by e3 is profiled: e3 hands its environment to the runner,
and the report lands in the task's log. `EAST_PROFILE_INTERVAL=N` (seconds)
also prints the profile so far every N seconds while the work runs, a call
still under way counted with its time so far; an interval that is not a
number of seconds is said and ignored. east-py's runner prints the same
report (the profiler is libeast-c's). Off, profiling costs one branch per
call.

The `ir` toolbox (issue #627) works on IR files without running them:

```bash
# The canonical form of an IR file: loc_ids stripped, variables/labels renamed in
# the TypeScript lowering's order, captures recomputed, recursive type ids renumbered
east-c ir normalize program.json -o canonical.json

# Normalize two IR files and report the first structural difference (exit 1) or
# "identical" (exit 0); --raw compares as-is
east-c ir diff program.json rebuilt.beast2

# json <-> beast2 with the source map intact
east-c ir convert program.json -o program.beast2
```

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

Business Source License 1.1 — see [LICENSE.md](LICENSE.md). Same terms as `east-c` core.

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
