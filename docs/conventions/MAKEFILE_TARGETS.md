# Makefile targets (canonical)

**Applies to:** every directory with a `Makefile` in this monorepo
(root and each `libs/<lib>/`).

The canonical interface to this monorepo is `make`, not `npm run` or
`pnpm run`. Every `CLAUDE.md` should reference `make` targets; raw
`pnpm`, `cmake`, `ctest`, or `uv` invocations should appear only when
debugging Makefile output.

---

## 1. Why not `npm run`?

This monorepo is a pnpm workspace. Per-package `npm` scripts are not
used — pnpm coordinates builds in topological order across the
workspace. `npm run build` in a package directory may work, may not,
and won't pick up local workspace deps the way pnpm does. **Always
use `make`.**

---

## 2. Root-level targets

Run from the workspace root:

| Target | What it does |
|---|---|
| `make install` | `pnpm install` + `uv sync` (east-py) + `cmake` config (east-c). One-shot setup. |
| `make build` | Build every TS package in topological order. |
| `make test` | Run every TS test suite. |
| `make lint` | Lint every package, and every plain-JavaScript and python file in the repo, after `make lint-coverage`. |
| `make lint-coverage` | Check that every code file is read by a lint (§3). Lints nothing; takes a second. |
| `make services-up` | Start Docker services (Postgres, MySQL, MongoDB, Redis, MinIO, FTP, SFTP, httpbin) for integration tests. |
| `make services-down` | Stop the services. |
| `make services-status` | Show service status. |
| `make test-export` | Export IR JSON from east + east-node + east-py for cross-runtime compliance tests, each corpus into its directory under the checkout's `tmp/` (§4). Required before east-c/east-py/east-web compliance runs. |
| `make test-all` | `services-up` + `test-export` + `test` + east-web compliance + east-c tests + east-py tests + `services-down`. |
| `make clean` | Remove all build artifacts. |

---

## 3. Lib-level targets

The same target names work from each `libs/<lib>/` root and act on just
that lib. Example:

```bash
cd libs/east && make build      # builds only east
cd libs/east && make test       # tests only east
cd libs/e3 && make help         # lists e3-specific extras (e.g. `make test-integration-shard`)
```

A lib's `make build`, `make test` and `make lint` run its packages' own
scripts, `pnpm -r --filter='./packages/*' run <script>`. A lib's own
`package.json` defines no `build`, `test` or `lint` script (#1115): the root's
`pnpm -r` runs every workspace package that has one, so an aggregate's script
would run its packages a second time, beside their own runs and ahead of their
dependencies. What a lib does beyond its packages' scripts — east-web's
compliance run, say — is its Makefile's.

A lib whose packages lint with the East rules (`east/east-rules`: e3,
east-ui, east-node, east-web, east-llm, east-py for east-py-datascience's
TypeScript, and the tooling libs below) builds them at the start of its
`make lint`: east-diagnostics, then eslint-plugin-east, which loads them from
its dist. A rule changed in the checkout is the rule linted with, and a fresh
checkout needs no step of its own for them.

The tooling libs have no lint config of their own: east-diagnostics,
eslint-plugin-east, tsserver-plugin-east, east-plugin, east-claude-plugin,
east-codex-plugin and create. Each package's `lint` script is `eslint .`,
which finds the root's `eslint.config.mjs` from the package's folder and
lints that folder alone. Its dev dependencies are the root `package.json`'s.
A new tooling package is added to that config's list.

Plain JavaScript is the root's, wherever it sits: a lib's config lints its
TypeScript and no `.js`, `.mjs` or `.cjs` file. The root's `lint:js`
(the last step of the root's `lint`) lints them all by the same root config —
the release scripts under `scripts/`, a package's entry, build, bench and
fixture scripts, the lint configs and the rules written beside them, and the
scripts of the C and Python libs and of `docker/`, which have no eslint of
their own. A new script is linted with nothing added anywhere; what the config
passes over (build output, the design system's export, the scaffolder's
templates) it lists, each with why. `lint:js` names one folder of TypeScript
beside them, `libs/east-ui/scripts`: the two modules the renderer packages'
snapshot harnesses share, which sit in no package. CI runs it in
`Lint tooling`, on any change to such a file.

**Every code file is read by a lint.** Each lint finds its own files, so a
file in a folder no config names, in a package with no lint, or of a kind a
config's patterns miss is read by none, and its lint passes having never run
on it. `make lint-coverage` (`scripts/check-lint-coverage.mjs`, the first step
of the root's `make lint`) asks each lint what it reads — eslint by the config
each package's `lint` and the root's `lint:js` find, ruff
(`ruff check --show-files`), East's rules for C — and holds git's list of
TypeScript, JavaScript, python, C and C++ files to the answers:

- a code file is given a rule by a lint, or sits under a folder
  `PASSED_OVER` lists with why (`scripts/lib/lint-coverage.mjs`): another
  project's code, a project not yet made, code wrong on purpose;
- a listing that passes over nothing any more fails it too, so the list stays
  what the repository is;
- a package's `lint` script is `eslint .`; one written another way fails the
  check, which will not guess what it reads.

A lint needs no setting from whoever runs it. The e3 renderers' typed lint
takes about 7 GiB of heap, past node's default limit, so `e3-ui-components`
writes its `eslint` with the heap: `node --max-old-space-size=8192
node_modules/eslint/bin/eslint.js .`. `make lint` in the lib and at the root,
and CI's, all run that script, and the check reads it as `eslint .`. A lint
that outgrows node's default is given its heap there, never in a workflow's
environment alone, where a developer's `make lint` would not have it.

"Read" is the least a lint can do, and which rules a file is held to is its
config's to say, but for one. The East value rules (`east/east-rules`,
`EAST_TS_INTEROP.md` §11) know an East value by its TypeScript type, so they
run only where a lint reads a file with types. The same check holds that:
each TypeScript file a lint reads is read with types and held to them at
`error`, or sits under a folder `WITHOUT_EAST_RULES` lists with why — East's
own source, which the rules cannot tell a value in, and the harnesses Vite
bundles and no project type-checks (`snapshot/`, `standalone-export/`,
`libs/east-ui/scripts`), held to the rules that need no types. A new folder
linted without types fails it, and so does a listing nothing needs.

Cython and shell have no lint configured: the check counts their files and
holds them to nothing. CI runs it in `Lint coverage`, on a change to any code
file or to what decides which files a lint reads.

Python is east-py's, wherever it sits. `make lint` in `libs/east-py` runs
four checks, each a target of its own:

- `lint-headers`: the license headers of this lib's python.
- `lint-ruff`: ruff over every python file in the checkout. A file under
  `libs/east-py` reads that lib's configuration (a package's own where it has
  one); the rest — the release scripts, docker's checks, a package's python
  tests — read the root's `ruff.toml`, which is east-py's rule set. A new
  python file anywhere is linted with nothing added; what it passes over
  (the scaffolder's templates, a carried third-party reader) is listed in the
  configuration that skips it, with why.
- `lint-east`: the East rules, `east-py lint packages scripts`. Every rule
  over the packages' sources, bench and scripts; the rules over python's own
  handling of East values (`HOST_VALUE_RULES`) over each test tree. No path is
  listed. `docs/conventions/EAST_PY_INTEROP.md` §8 says what each rule holds.
- `typecheck`: mypy over each package's source, by the package's own
  configuration. It says the same with the optional libraries installed and
  without them.

CI runs `lint-ruff` and `lint-headers` in `Lint Python`, on a change to any
python file in the repo, and `lint-east` and `typecheck` in `Test east-py`,
which has the lib built.

C is east-c's. `make build` in `libs/east-c` fails on a compiler warning in
its own sources (`EAST_C_WERROR`, on by default there and in CI's builds;
`EAST_C_WERROR=OFF` builds past one), and `make lint` runs three checks that
build nothing, each a target of its own:

- `lint-format`: clang-format over every `.c`, `.cc` and `.h`.
- `lint-sources`: East's rules for C, `scripts/check-c-sources.mjs`, over
  every C and C++ source and header under `libs/east-c/packages`. No path is
  listed; a rule names the files it allows.
- `lint-tidy`: clang-tidy's bug-finding checks (`libs/east-c/.clang-tidy`) over
  the C sources, each as the build compiles it. It configures `build-tidy`
  for its compile commands; needs cmake, uv and node.

`docs/conventions/EAST_C_INTEROP.md` §7 says what each holds. CI runs all
three in `Lint east-c`.

Lib-specific extras (run `make help` in each):

| Lib | Notable extras |
|---|---|
| `libs/east` | `make test-floor` (the tests again on an engine with nothing newer than ES2023, as the oldest browsers East runs in are: `BROWSER_FLOOR.md`), `make test-export` (the describeEast suites as IR, into `EAST_TEST_IR_DIR`), `make export-examples` (every example as IR, into `EAST_EXAMPLES_IR_DIR`), `make query-corpus` (rewrite the checked-in query fixtures `test/fixtures/query-corpus.beast2` and `query-fixture.beast2` from their sources; their specs fail while either is stale), `make query-types` (rewrite `test/fixtures/query-types.json`, jq 1.8.1's runs of the query type matrix — jq on the PATH — and `devdocs/QUERY.md` §16.5's tables), `make query-types-tables` (the tables alone, from the checked-in runs), `make paged-weights` (rewrite `test/fixtures/paged-weights.beast2`, the decoded weights every runtime's pager cache is held to; its spec fails while it is stale) |
| `libs/e3` | `make test-packages` and `make test-integration` (the two halves of `make test`), `make test-packages-core` and `make test-packages-rest` (e3-core's unit tests, or `SHARD=n`'s of CI's two shards split by recorded time, and every other package's), `make test-integration-shard SHARD=n` (one of the four integration shards CI runs side by side, split by recorded time, or of `SHARDS=n`; `make integration-shard-specs SHARD=n` prints its specs), `make e2e-stack` (the local stack the environment e2e installs), `make install-job` (the Windows job launcher) |
| `libs/east-c` | `make lint-format`, `make lint-sources` and `make lint-tidy` (the three C checks of `make lint`, above), `make unit` (ctest gates), `make test-east-c`, `make test-east-c-std`, `make test-east-c-datascience` (east-py-datascience's OR-Tools, XGBoost and neural-network suites over east-c-datascience's libraries; `make build EAST_C_DATASCIENCE=ON` after `make fetch-ortools fetch-libtorch`, the pinned prebuilt OR-Tools and libtorch), `make sync-datascience-deps` (update east-c-datascience's libtorch, XGBoost and OR-Tools pins and vendored archive from `libs/east-py/uv.lock`), `make stage-datascience` (the libraries as the npm package ships them), `make check-datascience-floor` (every staged file held to the glibc floor; passes for a build on the floor, AlmaLinux 9, as the release builds), `make test-east-c-llm` (east-llm's inference suite over east-c-llm; `make build EAST_C_LLM=ON` after `make fetch-llama`, which builds the pinned llama.cpp), `make stage-llm` and `make check-llm-floor` (as the datascience two), `make leak-check-all` (ASan/LSan), `make fuzz` (clang's libFuzzer under ASan over what a patch unit reads — a segment, a patch's operations, a fence and a manifest — for `FUZZ_SECONDS`, 60 by default; needs clang), `make bench-cli` (the interpreter, emit-sink and paged-read benchmarks the CLI is profiled on), `make gen-builtin-arity` and `make gen-case-map` (rewrite the generated tables: how many arguments each builtin takes, from a built `libs/east`, and what upper and lower case make of each character, from Node's Unicode) |
| `libs/east-web` | `make test-compliance` (east-node-std's exported compliance suite over east-web-std, from `EAST_NODE_STD_IR`; `make test` exports it first) |
| `libs/east-py` | `make lint-headers`, `make lint-ruff`, `make lint-east` and `make typecheck` (the four python checks of `make lint`, above), `make check` (lint + test), `make coverage`, `make test-conformance` (IR → python → IR round trip over the exported corpus + examples, #627); in `packages/east-py`, `make test-file FILE=…` (one test file, or any pytest arguments, against the exported corpora) |
| `libs/east-llm` | `make test-export` (the shared suites as IR, into `EAST_LLM_IR_DIR`; `make test-east-py-llm` in `libs/east-py` and `make test-east-c-llm` in `libs/east-c` replay them) |
| `libs/east-ui` | `make test-export` (east-ui's suites as IR, into `EAST_UI_TEST_IR`), `make design` (serve the design system's export, `app_design_system/`, on :5174), `make east-ui-examples-html-<key>` (per-example HTML snapshot), `make east-ui-examples-html-all`, `make build-js` (the JavaScript the tests run: the IR by tsc, the renderers with no type-check and no declarations; `build-js-ir` and `build-js-renderers` its two halves), `make build-checked` (every package a test or lint reads type-checked, beside the tests), `make check-apps` (over it, the showcase type-checked), `make build-showcase-js` (the showcase's bundle over `build-js`), `make test-group GROUP=components\|ir\|node\|showcase\|e3-components\|rest\|queries` (seven groups covering every package once, over what is built; e3 renderer Vitest takes `SHARD=n/count`, split by the times CI recorded; the CLI's query-equivalence spec takes `PART=k/n`), `make test-responsive` (the showcase's Playwright suite over the built showcase, exactly as CI runs it; `SHARD=n/total` runs one CI job's share, the tests split by the times CI recorded), `make proof-editing` (the editing core's proof: east-ui-components' harness past the budgets the tests run it at, some hours of a core's time, so no part of `make test`; `PART=` runs one of its parts, `LIST=1` says which tests a part runs and runs none; `make proof-editing-parts` names the parts; CI runs it, a part a job, for a pull request labelled `proof:editing`, nightly on main and by hand, and holds a pull request that changes what the harness loads to it: `.github/workflows/proof-editing.yml`), `make build-js-east-ui` (east-ui alone, compiled: what the proof reads of this lib's builds) |
| `libs/east-plugin` | `make index` (regenerate the committed example index, `index.json`, from every lib's `*.examples.ts`), `make package` (build, bundle both hosts and assemble both agent plugins under `marketplace/`, a local marketplace for Claude Code and Codex, never committed; the release publishes them to npm, #1309). `libs/east-claude-plugin` and `libs/east-codex-plugin`: `make build` does the same for one host, `make test` runs that host's tests over its assembled plugin |

**Every `make build` type-checks.** A package built by `tsc` type-checks as
it builds. A package bundled by vite or esbuild strips types without
checking them, so its `build` script runs `tsc` first — over its sources,
tests and scripts (`tsconfig.typecheck.json` in `east-ui-components` and
`e3-ui-components`; `tsconfig.json` in `east-ui-showcase`, the extension
webview and the `create-*` entries). A type error anywhere in the package
fails `make build`. A new bundled package does the same (#589). CI's
east-ui tests run on `make build-js`, which checks nothing, while
`make build-checked` type-checks every package a test or lint reads beside
them and `make check-apps` the showcase over it:
together they check what `make build` does (#1466).

---

## 4. Shared paths (`paths.mk`)

The root `paths.mk` holds the paths every Makefile shares, so no script,
spec or test works one out itself (#1114):

- `REPO_ROOT`, the checkout's root;
- each exported test corpus, under the checkout's own `tmp/` (gitignored):
  `EAST_TEST_IR_DIR`, `EAST_EXAMPLES_IR_DIR`, `EAST_NODE_STD_IR`,
  `EAST_NODE_IO_IR`, `EAST_DATASCIENCE_IR_DIR`, `EAST_UI_TEST_IR` and
  `E3_UI_SHOWCASE_TEST_IR`;
- `EAST_NODE_CLI`, the checkout's own east-node CLI, which east-py's
  three-way sweep runs.

The root Makefile and every lib's include it (`include paths.mk`, `include
../../paths.mk`; a package's, `include ../../../../paths.mk`). Each variable
is exported to the recipes, and a value already in the environment wins. So
two checkouts on one machine each export and gate against their own corpora.

Nothing else defaults a path. A `test:export` script refuses to run without
its variable, and a spec or test that reads a corpus skips without it (or
fails, where it never skips), saying to run it through make. A new corpus
gets its variable in `paths.mk`.

---

## 5. When to use `pnpm` directly

Almost never. The exceptions:

- `pnpm install <new-dep>` to add a dependency to a package.
- `pnpm -r run <script>` if you need a script that isn't wrapped by a
  Makefile target.
- Debugging: `pnpm --filter @elaraai/foo run bar` to isolate one
  package's behaviour.

Everything else flows through `make`.

---

## 6. Adding a new target

When you add a new make target to a lib's Makefile, also:

1. Make the `help` target list it.
2. If it applies workspace-wide, plumb it through the root Makefile.
3. Update this file.
