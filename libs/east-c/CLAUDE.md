# east-c

C port of the East language runtime. Five packages:

- `packages/east-c/` — Core runtime (types, values, IR, compiler, builtins, serialization).
- `packages/east-c-std/` — Standard platform functions (console, fs, path, crypto, time, random, fetch, test).
- `packages/east-c-datascience/` — east-py-datascience's platform functions on this runtime, family by family (Google OR-Tools, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS on NOMAD 4, Optuna TPE, and the neural networks stated as data on libtorch — 10 families / 94 platform functions), in C++ over the C API; built on request (`EAST_C_DATASCIENCE=ON`) against a prebuilt OR-Tools (`scripts/fetch-ortools.sh`, the AlmaLinux 9 archive: glibc 2.34, also providing Eigen 3.4 and Boost.Math headers), a prebuilt libtorch (`scripts/fetch-libtorch.sh`, pinned in `scripts/libtorch-pins.json`) and vendored XGBoost, LightGBM, LBFGSpp, and NOMAD 4 sources, as shared libraries the CLI opens at run time (`libeast-c-datascience`, `libnomad` for LGPL-3.0 NOMAD, and `libeast-c-nn` for the libtorch half, opened by the first `nn_*` call) — `packages/east-c-cli/src/package_loader.c` finds them through `EAST_C_PACKAGE_PATH`, beside the binary, under `/usr/local/lib/east-c`, or in the build tree — and held to east-py-datascience's own exported suites. Published as `@elaraai/east-c-datascience` (+ `-linux-x64`) beside the runner; `scripts/stage-datascience.sh` stages what the package ships. See its `CLAUDE.md`.
- `packages/east-c-llm/` — `@elaraai/east-llm`'s inference functions on llama.cpp, in C++ over the C API; built on request (`EAST_C_LLM=ON`) against the pinned llama.cpp (`scripts/fetch-llama.sh`, `scripts/llama-pins.json`), as `libeast-c-llm`, which the CLI opens as it does the datascience package: `package_loader.c` holds the table of packages it knows, and either is built and installed without the other.
- The CLI links the whole runtime and exports it (`LINK_LIBRARY_OVERRIDE WHOLE_ARCHIVE`, `ENABLE_EXPORTS`), so a package library binds to the one runtime in the process; CMake ≥ 3.24.
- `packages/east-c-cli/` — Native C CLI binary source **and** the npm launcher `@elaraai/east-c-cli`. The same directory carries both: CMake builds the binary; `package.json` + `bin/east-c.mjs` are the npm-side launcher that resolves a per-platform binary (`@elaraai/east-c-cli-<target>`) via `require.resolve` and spawns it. Per-platform packages are generated at release time, not committed.

## Commands

```bash
make build    # Build the runtime, std and the CLI; a compiler warning fails it
make build EAST_C_DATASCIENCE=ON  # … and east-c-datascience's libraries (after make fetch-ortools fetch-libtorch)
make lint     # clang-format, East's rules for C and clang-tidy (builds nothing)
make unit     # Run the ctest gates (no exported IR needed)
make test     # Gates + both compliance suites
make test-east-c-datascience  # The data-science suites (make -C libs/east-py test-export first)
make build EAST_C_LLM=ON && make test-east-c-llm  # east-c-llm and its suite (after make fetch-llama; make -C libs/east-llm test-export first)
make stage-datascience        # Stage the datascience libraries as the npm package ships them
make check-datascience-floor  # … and hold every file to the glibc floor (passes for a build on it: AlmaLinux 9)
make bench-cli # The interpreter, dict-output and paged-read benchmarks (needs a built libs/east)
make fuzz     # libFuzzer under ASan over what a patch unit reads (needs clang; FUZZ_SECONDS=60)
make clean    # Remove build directory
```

See `../../docs/conventions/MAKEFILE_TARGETS.md` for the full target list.

## East values in C

Read [`../../docs/conventions/EAST_C_INTEROP.md`](../../docs/conventions/EAST_C_INTEROP.md)
before writing C or C++ that touches an East value. In short: compare with
`east_value_equal` / `east_value_compare`; read and write a float's text with
`east_strtod_c` / `east_fmt_double`; read a Set or Dict through
`east_set_at` / `east_dict_key_at` / `east_dict_val_at`; leave a value's
collector header to the core; size every write to its buffer (`snprintf`,
never `sprintf` / `strcpy` / `strcat`); and write a check that must run as a
counted failure, never an `assert` (the build is a Release build).

Three things hold it. `make build` fails on a compiler warning in east-c's own
sources (`EAST_C_WERROR`, on for `make build` and CI). `make lint` runs
East's rules for C (`make lint-sources`: the rules in
`../../scripts/lib/c-sources.mjs`, each with the files it allows) and
clang-tidy's bug-finding checks (`make lint-tidy`: `.clang-tidy`). A finding is
fixed where it is: there is no comment that silences either.

## Compliance tests

IR JSON test files are exported from the TypeScript `east` package into `EAST_TEST_IR_DIR` — the root `paths.mk` sets it to the checkout's `tmp/east-test-ir`, and supplies it to every target here.

```bash
# Export IR from the TS side first (from the workspace root)
make test-export

# Then run compliance tests
make test-east-c       # east-c core
make test-east-c-std   # east-c-std
make test-all          # gates + both

# Run a single compliance test (the checkout's export, from libs/east-c)
./build/packages/east-c/test_compliance ../../tmp/east-test-ir/Array.json
# A test named "… (x86-64)" pins an answer only x86-64 gives (a native
# library's own floating point); the harness skips it elsewhere, as [-]

# ASan/LSan over the whole corpus — the oracle for any lifetime change
REBUILD=1 make leak-check-all
```

The ctest gates (`make unit`) hold what no IR reaches. Two read TypeScript's
exported beast2 corpus, and skip without it: `test_beast2_corpus` writes every
corpus value to TypeScript's bytes, and `test_beast2_recut` re-cuts and patches
every one and holds each result to the Writer. Two more hold a patch unit with
no corpus: `test_unit_patch_memory` holds its memory as its collection and its
operations grow, and `fuzz_patch_replay --self-test` replays the fuzz target's
seeds and a fixed set of inputs made from them
(`packages/east-c/fuzz/fuzz_patch.c`; `make fuzz` runs it coverage-guided).

## Architecture

- C11, CMake.
- Reference counting for memory management (`EastValue`, `EastType`).
- Tree-walking interpreter (not code generation). Variables are resolved to
  frame cells once, at IR construction (`src/ir_resolve.c`); a resolved read
  is verified against the live frame and falls back to the by-name walk, and
  `EAST_C_NO_SLOT_RESOLVE=1` skips the resolver so every read takes that walk
  — the oracle the resolved path is checked against.
- A closure holds the frame it was made in, unless the resolver marked its
  function `closed` (it reads nothing it does not bind). The evaluator drops
  every frame it makes through `frame_release` (`src/compiler.c`), which
  unbinds a frame only what it binds still holds — a closure, or a struct,
  array, dict or ref with one inside, walked within a small bound — at once,
  without waiting for a collection (#1002, #1010). The cycle collector
  (`src/gc.c`) counts references to the frames closures hold as it counts them
  to values, and reclaims the rest — a closure that escaped and was dropped
  later — at a collection; one it first finds alive is promoted, and waits for
  a full collection, which a single long call never runs (#1013).
- A Set or Dict of up to `EAST_SMALL_COLLECTION_MAX` elements keeps them in
  its sorted arrays alone (`items`, `keys`/`values`), with no B-tree; one more
  moves them into a tree, whose lazily synced cache the arrays become (#1005).
  Only `src/values.c` touches either store — everything else reads through
  `east_set_at` / `east_dict_key_at` / `east_dict_val_at`.
- `int64_t` for integers (no bigint).
- Async preserved in IR but executed synchronously.
- Typed jq queries (#875) reach east-c as a call of the `Query` builtin
  (`src/builtins/query.c`, #1041), which gives its second argument, the
  query's translation: ordinary East IR, translated by the SDK that checked
  it (`libs/east/devdocs/QUERY.md` §15). The builtin never reads the query it
  carries, and nothing else in the runtime is query-specific. The compliance
  runners and the leak check take the query suites from
  `/tmp/east-test-ir/query-*/`: jq 1.8's conformance cases
  (`query-conformance/`, #924), the type matrix (`query-types/`) and the
  query corpus (`query-corpus/`, #987), all raw translations, and the `Query`
  builtin from `East_jq.json`. `tests/test_query_paged.c` runs the query
  corpus's translations over paged inputs.

## Reference implementations

- TypeScript: `../east` (core), `../east-node/packages/east-node-std` (platform).
- Python: `../east-py` (core + platform in one package).

## Key files

- `packages/east-c/include/east/` — public headers.
- `packages/east-c/src/` — core implementation.
- `packages/east-c/src/builtins/` — builtin operations.
- `packages/east-c/src/serialization/` — JSON, Beast2, CSV, East text.
- `packages/east-c/src/type_of_type.c` — IR JSON decoder.
- `packages/east-c/src/ir_resolve.c` — static name resolution over a built IR tree.
- `packages/east-c-cli/contrib/` — benchmark generators for the interpreter,
  dict-output and paged-read profiles (`make bench-cli`).
- `packages/east-c/tests/` — unit tests and compliance runner.
- `packages/east-c-std/` — platform functions.
- `packages/east-c-datascience/` — the data-science platform functions (C++); `src/value_util.h` is how C++ reads East values and builds results in the declared type.
- `packages/east-c/include/east/location.h` — `EastLocation`, on its own so `eval_result.h` (what a platform function answers) names no IR header; the headers a platform package reaches (`types.h`, `values.h`, `json.h`, `eval_result.h`, `platform.h`, `hashmap.h`) carry `extern "C"` guards for C++ consumers.
