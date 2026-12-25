---
name: east-contribute
description: "Contributes a change to the East monorepo (elaraai/east-workspace) from a GitHub issue to a pull request that is ready to merge. Use when (1) given an issue number or URL for elaraai/east-workspace to design, implement or fix ('work on issue 42', 'implement this issue', 'fix #37'); (2) changing source inside the monorepo's libs (east, east-node, east-web, east-c, east-py, e3, east-ui, create, or the tooling: east-diagnostics, eslint-plugin-east, tsserver-plugin-east, the agent plugins), where the repo's hard rules, the East language servers for TypeScript and python, the examples-and-tests contract and the CI checks apply; (3) triaging which lib and skill an issue touches, and finding the capability or shared layer that already exists before writing a second one; (4) taking a change from a branch through build, test, lint and diagnostics to a pull request. Not for building an application with East: that is east-design and east-project."
---

# East Monorepo Contributor Workflow (issue → pull request)

Takes a GitHub issue of `elaraai/east-workspace` to a pull request that is ready to merge: the right lib and layer, East code both language servers pass, tests and examples beside it, every CI check green. It is for changing the **monorepo itself** (`east`, `east-node`, `east-web`, `east-c`, `east-py`, `e3`, `east-ui`, `create` and the tooling libs), not for building an app with East.

This skill routes; it does not restate. The rules live in the root `CLAUDE.md`, in `docs/conventions/` and in each lib's `STANDARDS.md` and `CLAUDE.md`. A copy of a rule here goes stale and then teaches the old rule. Where this file and one of those disagree, that file is right and this one is the bug: fix it in the same pull request.

## Before writing code — search the example index

Every East API has a tested example in the plugin's index — the index IS the
API reference, printed from each example's IR in TypeScript or python. Before
writing or changing East code:

1. Call `mcp__plugin_east_east__search_east_examples` for each capability you
   are about to use — `language: "python"` for east-py, `"typescript"`
   otherwise. Summaries come back first: id, signature, the inputs and the
   expected result, a few hundred bytes each.
2. Fetch the one or two that match with `mcp__plugin_east_east__get_east_example`
   and pattern your code on them.
3. Do not read `node_modules/@elaraai/**` or `*.examples.ts` files wholesale,
   and do not reason from `.d.ts` signatures: the index holds the same
   programs, exact and far cheaper, and the signatures omit the runtime rules
   that make East code correct.

Nothing is injected for you; the search is the step.

## Quick start

```bash
gh issue view <n> --repo elaraai/east-workspace --comments    # the whole issue and every comment
git fetch origin
git worktree add ../<slug> -b elaraai/<type>/<slug> origin/main   # a checkout of its own, off today's main
cd ../<slug> && make install && make build      # the language servers and the tests both read dist/
cd libs/<lib> && make build && make test && make lint             # the lib you changed, then each lib downstream
```

Between the build and the gates: `east_status` reports both language servers ready (§3), every edit's diagnostics are read and fixed, and the change sits in the layer that owns it (§2).

## Decision tree

```
What does the issue ask for?
│
├─ A bug fix ............... run its reproduction first (§4); fix it in the layer that owns the rule (§2)
├─ A feature ............... build the issue's design as written; ask where it is ambiguous
├─ Tests only .............. no product code; for shared machinery, the layer's own exhaustive suite
├─ A lint rule ............. asked of TypeScript, python and C: its row in EAST_RULES.md (§8)
├─ A design ("Design:") .... a design document, not code
└─ Docs or a skill ......... docs/conventions/SKILLS_STANDARD.md; a lib's SKILL.md needs the owner's yes (§8)

What does the change touch?
│
├─ East code in TypeScript . a file importing @elaraai/east: an e3 record's mutations and indexes,
│                            a ui() body, an east-ui factory, an example → §3, §5, §6
├─ East code in python ..... a file importing east → §3, §5
├─ A decoded East value .... a renderer, a store, a codec → hard rule 2, §5
├─ A UI component .......... an interface and a renderer, over shared layers → hard rules 3 to 5, §2
├─ Anything drawn .......... a mock, a renderer, a recipe, a slot → the design gate first (§2)
├─ What e3 stores or ships . WIRE_MIGRATION.md, BEAST2_WIRE_VERSION.md, §5's e3 rules
└─ A runner capability ..... east-node, east-c and east-py together, or none (§5)
```

## The hard rules

The root `CLAUDE.md` opens with five rules that no task overrides. Read them there, in full, before the first edit. In short:

1. **Read the whole file before editing it, or designing against it**: recently, after its last change, your own edits included. Grep locates a file; it never stands in for reading it.
2. **East values through East**: printed, read, compared, ordered, collected and typed with East's utilities, never a JavaScript or python stand-in.
3. **Never build a UI component from East UI components**: a component is an interface (one payload through its carrier) and a renderer that builds it in the browser.
4. **No one-kind special cases in shared machinery**: generalise the shared path for every kind, or add a developer `FunctionType` prop. Before every commit, grep the diff for `kind === "` and justify each hit.
5. **Behaviour lives in shared, tested layers; components render**: find the layer before writing code, lowest first, and name it in the pull request (§2).

## The loop

```
0 UNDERSTAND  the whole issue and its comments; its scope, and no further
1 TRIAGE      issue → lib(s) → per-package skill(s) → the CI your change sets off
2 DISCOVER    the feature register: does it exist already, and which shared layer owns it?
3 TOOLING     both East language servers live; their findings read after every edit
4 REPRODUCE   a bug: run the reproduction and confirm the cause before editing
5 IMPLEMENT   in the owning layer, with TypeDoc, to the interop rules and e3's
6 EAST CODE   every public method a spec exercises has an example() beside it
7 VERIFY      make build → make test → make lint, the lib and each lib downstream; then CI
8 SYNC        docs, skills, the example index
9 PR          branch → commit → pull request; push only when the user says so
```

Never skip 0, 2, 3 or 7.

---

## 0. Understand

Read the body and every comment: a comment may change the scope or overrule the body. Given the issue's text pasted instead of its number, work from that. An issue usually names the root-cause file and the intended fix. Start there instead of deriving it again, and check its `file:line` citations against today's main, which may have moved. Build to the stated scope and stop: a `Defer` list is not yours. Where the design is ambiguous, or the code contradicts the issue, ask.

## 1. Triage: issue → lib → skill → CI

Load the per-package skill before writing against a lib's API, and read that lib's `CLAUDE.md` and `STANDARDS.md` (a package may have its own of each).

| Area | Directory | Skill | Also read (`docs/conventions/` unless a path) |
|---|---|---|---|
| Core language | `libs/east` | `east` | `BROWSER_FLOOR.md`; `EAST_CODEGEN.md` for `src/codegen/` |
| Node platform | `libs/east-node/packages/east-node-{std,io,cli}` | `east-node-std`, `east-node-io` | the package's `STANDARDS.md` |
| Browser platform | `libs/east-web/packages/east-web-std` | none: it is east-node-std's API | `libs/east-web/CLAUDE.md`, `BROWSER_FLOOR.md` |
| C runtime | `libs/east-c` | none | `libs/east-c/CLAUDE.md`, `EAST_C_INTEROP.md`, `BEAST2_WIRE_VERSION.md` |
| Python runtime | `libs/east-py/packages/east-py{,-std,-io,-datascience,-cli}` | `east-py`, `east-py-std`, `east-py-io`, `east-py-datascience` | `EAST_PY_INTEROP.md`, `PYTHON_OPTIONAL_DEPS.md` |
| Language models | `libs/east-llm/packages/east-llm`; the runtimes `libs/east-py/packages/east-py-llm`, `libs/east-c/packages/east-c-llm` | `east-llm` | `libs/east-llm/CLAUDE.md`; the row of the runtime you change |
| Execution engine | `libs/e3/packages/{e3-types,e3,e3-core,e3-cli,e3-api-client,e3-api-server,e3-rack,e3-api-tests,e3-web}` | `e3` | `E3_BACKEND_SEAMS.md`, `WIRE_MIGRATION.md`, `libs/e3/design/` |
| UI | `libs/east-ui/packages/{east-ui,east-ui-components,e3-ui,e3-ui-components,e3-ui-cli}`, the two showcases, `east-ui-e2e` | `east-ui`, `e3-ui`, `e3-ui-cli` | `EAST_UI_DESIGN_GATE.md`, `EAST_UI_PROP_PATTERNS.md`, `BROWSER_FLOOR.md`, each package's `CLAUDE.md` |
| Scaffolder | `libs/create` | `e3-create` | its README |
| Diagnostics | `libs/{east-diagnostics,eslint-plugin-east,tsserver-plugin-east}` | none | each README, `EAST_RULES.md` |
| Agent plugins | `libs/{east-plugin,east-claude-plugin,east-codex-plugin}` | none | `libs/east-plugin/README.md`, `SKILLS_STANDARD.md` |

**What your change sets off.** A test workflow runs when a path in its `paths:` filter changes, and a lib sets off every lib built on it. The filters are the truth:

```bash
grep -l "libs/<lib>/" .github/workflows/*.yml     # every workflow a change under libs/<lib> starts
```

| A change under | Starts the tests of |
|---|---|
| `libs/east` | east, east-node, east-web, e3, east-c, east-py, east-ui, the diagnostics |
| `libs/east-node` | east-node, east-web, e3, east-c, east-py, east-ui |
| `libs/east-web` | east-web, e3, east-ui |
| `libs/east-c` | east-c, east-py, e3, east-ui |
| `libs/east-py` | east-py, e3, east-ui (and east-c, for east-py-datascience) |
| `libs/e3` | e3, east-ui (and create, for `e3-core/tier/`) |
| `libs/east-ui` | east-ui |
| `libs/east-diagnostics`, `libs/eslint-plugin-east` | the diagnostics, east-ui |

Build the union locally. Run a downstream lib's tests when the change reaches an exported type, IR or a stored form; otherwise the edited lib's tests and a root `make build` are enough before CI. §7 lists the checks every pull request gets.

## 2. Discover: the feature register

**Before writing new code, confirm the capability does not already exist.** The same primitive often lives in a sibling lib, and a second copy is the most expensive mistake here. There is no hand-kept catalog. The register is a procedure, each step reaching past the one before:

1. **The example index**: `search_east_examples`, two or three phrasings, a `package` filter, `language: "python"` for the east-py spelling.
2. **The lib's `SKILL.md`**: its decision tree and contracts, for what has no example yet.
3. **The export barrels and the source**, the only step that reaches east-c, the CLIs, e3's internals and the tooling:
   ```bash
   grep -rnE "export (const|function|class|interface|type) <Name>" libs/*/src/index.ts libs/*/packages/*/src/index.ts
   grep -rn "<concept>" libs/<lib>/packages/*/src        # by name, then by shape
   ```
4. **Work in flight**: `gh search issues --repo elaraai/east-workspace "<capability>"`, and `gh search prs` the same.
5. **The issue's own pointer**: where it cites `file:symbol`, start there.

**The second copy lint already refuses.** The commonest one is East's own utilities written again by hand: two values compared by their JSON text or with `===`, a variant built as a literal, a Float or a DateTime printed or read the host's way, a struct-keyed `Map`. Each fails `make lint` in the language it is written in, and python and C have their own (`EAST_TS_INTEROP.md` §11, `EAST_PY_INTEROP.md` §8, `EAST_C_INTEROP.md` §7). The fix is the utility, never an exemption.

A near match is extended, not copied. A new capability goes in the lib that owns the concern (§1's table; dependency order `east` → `east-node`, `east-web` → `e3` → `east-ui`, with `east-c` and `east-py` running exported IR).

**Inside a lib the same holds between components** (hard rule 5). A rule a component follows (a data change, an edit, a record's read or write, narrowing, search, paging, keys, a latest-wins token, a run layout) lives in a shared, exhaustively tested layer, and the component renders. The root `CLAUDE.md` names the UI packages' layers. Before the first edit:

1. Find the layer that already does it, lowest first: East's utilities, then the lib's runtime and contracts, then its shared folders.
2. Name the layer the change goes in. A component's own file is never the answer for a rule.
3. Where the change reaches more than one component, write the layer and its tests first, then make each component call it.
4. Grep every sibling for the same thing hand-rolled, and move each copy onto the layer in the same change.
5. Say in the pull request what is shared, what runs on it, and what you searched.

**Anything drawn goes through the design gate first.** Before designing, mocking or writing any UI in `libs/east-ui` (a mock, a renderer, a recipe, a slot), work through `docs/conventions/EAST_UI_DESIGN_GATE.md`, in order: look the thing up in the design system (`libs/east-ui/app_design_system/`: its README, `component-rules.md`, the card of each part); write a mock in the design system's own styles; find the part that already draws it in that page's **renderer reuse map**; read one sibling that already does the same thing, in full. The usual failure is not a wrong token: it is a second popover, form or banner built beside the shared one. There are no dialogs and no command palette. The plugin shows you the steps and the map with the first UI file you open, and refuses once a UI file written before that: make the lookups then, not after.

## 3. Tooling: both language servers, before and after every edit

Most of this monorepo is East code, or code that handles East values: an e3 record's mutations and indexes, a `ui()` body, an east-ui factory, a renderer decoding a payload, a python platform module, every `*.examples.ts`. `tsc`, `mypy` and `ruff` see none of East's own mistakes. The East language servers do, and the plugin runs both, here as in any East project:

| | TypeScript / TSX | Python |
|---|---|---|
| Server | east-diagnostics, over a real `ts.Program` | `east-py lsp` (`east.diagnostics`) |
| Reviews | a file importing `@elaraai/east` or an `@elaraai/east-*` package | a file importing `east` |
| Reports | type errors, and the East rules (`no-handrolled-variant`, `no-east-namespaced-type`, …) | the `EAS` rules on every change; the build's own errors on open and save |
| Needs | `make install`, and `make build` (it resolves `@elaraai/east` through `dist/`) | `libs/east-py/.venv`, which `make install` makes |
| Its rules, listed | `libs/eslint-plugin-east/README.md` | `uv run east-py lint --list-rules` |

Neither reviews `node_modules`, `dist`, `build` or `.venv`. Claude Code, Codex and Antigravity all show their findings. Codex shows none until you have trusted the plugin's hooks in `/hooks`.

1. **Before the first edit**, call `mcp__plugin_east_east__east_status` with the directory of the package you will edit. It must report the TypeScript diagnostics ready (typescript resolvable, a tsconfig found, `@elaraai/east` resolvable and built) and, for a python package, `east-py lsp ok`. "`east-py` did not answer" means python files get **no review at all**: run `make install`. Fix what it names before editing.
2. **After every edit**, read what comes back, and fix each finding before the next edit. East's review of the file arrives as the server's diagnostics or an `<east-code-review>` block, in e3, east-ui, east-node, east-py and every lib's examples alike. What the package's own `eslint.config.js` says of the file arrives as an `<east-lint-review>` block, in every lib: a dialog, a popover built by hand, a style on an element, a missing header. It leaves out the rules that read types, so `make lint` is still the word on a file.
3. **Before committing**, call `mcp__plugin_east_east__east_lsp_diagnostics` on each changed `.ts`, `.tsx` and `.py` file. An empty list is clean only while `east_status` reports ready: no publication means unavailable or pending, never a pass.
4. **Never silence a finding**: no `disabled` entry, no `eslint-disable`, no cast or `any` that makes it go away. Fix the code. Where a rule is wrong, say so in the pull request.

**Where the servers do not reach.** Core `libs/east`'s own `src/` and `test/*.spec.ts` import East by relative path, so nothing is reported there (its `test/*.examples.ts` import `@elaraai/east` and are reviewed). There the suite and the build are the check.

**What the servers do not replace:**

- `make lint` runs the rules as CI holds them, in every language (`MAKEFILE_TARGETS.md` §3 says what each target runs):
  - **TypeScript**: the East value rules over every package that handles East values. `EAST_TS_INTEROP.md` §11 lists the packages and says where `any` is refused: the rules tell an East value by its type and cannot see through one.
  - **Python**: `cd libs/east-py && make lint` runs ruff, the license headers, the East rules over every package (`EAST_PY_INTEROP.md` §8) and mypy.
  - **C**: `cd libs/east-c && make lint` runs clang-format, East's rules for C and clang-tidy (`EAST_C_INTEROP.md` §7), and `make build` there fails on a compiler warning.
  - **Every code file is read by a lint.** `make lint-coverage`, the first step of the root's `make lint`, fails for a file no lint reads and for TypeScript linted without types. A new folder or package is put where a lint finds it.
- The build's own errors, which no rule sees (a wrong declared output, a refused capture): `east-node check <built module…>` and `uv run east-py check path/mod.py` build a module's East functions and report at their lines. East's type checker is the builder, so a clean lint is necessary, not sufficient.

An editor gets the same rules from `@elaraai/tsserver-plugin-east`, `east-node lsp` and `east-py lsp`.

## 4. Reproduce (bugs) / design (features)

**Bug:** run the issue's reproduction and see it fail before editing: that proves the cause and stops a wrong fix. Write it as the test that will stay, in the layer that owns the rule, and see it fail on the unfixed code. A test that passes before the fix proves nothing.

**Feature:** build the issue's design as written. Do not invent another API.

## 5. Implement

**TypeDoc on every public API you add or change.** The form (tense, `@param`, `@throws` and `@example` by kind of class) is in the lib's `STANDARDS.md`. Those files still name an `east_compile` tool for checking an `@example`; there is none now. Make the example the body of an `example()` (§6), which the suite compiles and runs.

**East values, by language.** Open the document for what you are editing, and the per-package skill for the API you call:

| You are editing | Read first |
|---|---|
| TypeScript building or reading East values | `EAST_TS_INTEROP.md`, the `east` skill |
| Python building or reading East values | `EAST_PY_INTEROP.md`, the `east-py` skill |
| A python module wrapping an optional native library | `PYTHON_OPTIONAL_DEPS.md`, the package's `CLAUDE.md` |
| An east-ui or e3-ui factory, tag or renderer | `EAST_UI_DESIGN_GATE.md`, `EAST_UI_PROP_PATTERNS.md`, `libs/east-ui/CLAUDE.md`, the package's `CLAUDE.md` |
| Code a browser runs | `BROWSER_FLOOR.md` |
| A platform function | the owning package's skill |

**In the UI packages**, a renderer names theme tokens and recipes, never a raw value, and there are no dialogs: `libs/east-ui/CLAUDE.md` holds both, and `east-ui-components/CLAUDE.md` the renderer patterns and `BuilderFrame`. A new React part, slot recipe or piece of state is written only once the design gate's reuse map (§2) has no part that draws it.

**Match the package you are in, not its oldest sibling.** Read the code beside your change before copying an idiom from elsewhere.

**A document you contradict is part of your change.** Where the fix moves a package off a documented idiom, update that convention doc, `CLAUDE.md` or `STANDARDS.md` in the same pull request.

### e3's data and execution layer

It drifted once by growing a rule per door and a copy per runner. These stop it:

- **Every mechanism goes through a backend seam** (`StorageBackend`, `TaskRunner`, `ExecutionStateStore`, `TransferBackend`, the route factories' seams), so e3-cloud and e3-web share the logic, routes and tests. Shared logic never lives under `storage/local/`. A store's tests are a contract suite every backend runs; a route's are e3-api-tests. See `E3_BACKEND_SEAMS.md`.
- **A wire change names its migration.** A change to a persisted or packaged type says which kind of wire it changes and ships its repository upgrade step; no reader keeps a decoder for an earlier form. See `WIRE_MIGRATION.md`.
- **A new object kind carries a kind tag** that garbage collection recognises, and lands with its GC test. GC deletes anything it cannot see.
- **Collections enter the store through the one door**, `encodeDatasetBlob` (e3-types), never an encoder of your own.
- **A runner capability ships on every runner at once**: east-node, east-c and east-py in one change, over shared fixtures, or none.

## 6. East code in examples and tests (HARD RULE)

**Every distinct public method a `*.spec.ts` exercises has a matching `example()` in the sibling `*.examples.ts`** (`array.spec.ts` ↔ `array.examples.ts`). Examples are tested in CI and extracted into the search index. `docs/conventions/EXAMPLES_AUTHORING.md` is the authority: the helper's fields, when `returns` may be omitted (only `NullType` and `UIComponentType`: anywhere else the assertion passes falsely), the wiring with `assert.examples`, and the five example slots a UI component keeps.

**Imports, the one exception to know.** Everything imports the published name (`@elaraai/east`, `@elaraai/east-node-std`, …), except core `libs/east`'s own `test/*.spec.ts`, which import `../src/index.js`. Core's `*.examples.ts` use the published name like everyone else.

Where each lib's tests live. The lib's `STANDARDS.md` says how to write them:

- **east**: `test/<name>.spec.ts` beside `test/<name>.examples.ts`, the harness from `./platforms.spec.js`. `make test-floor` runs the suite on an engine with nothing newer than ES2023.
- **east-node**: specs and examples under each package's `test/`, `describeEast` and `Assert` from `@elaraai/east-node-std`.
- **e3**: `src/**/*.spec.ts` beside the code, on `node:test`, over a real filesystem (never a mocked `fs`); a backend's contract suites; `e3-api-tests` for routes; `test/integration` for the CLI end to end. `libs/e3/CLAUDE.md` lists what the package tests need (Chromium, an exported compliance suite, httpbin).
- **east-py**: pytest. east-py-datascience is hybrid: TypeScript holds the types and the tests, python the implementation, and its examples are `*.examples.ts`.
- **east-ui, e3-ui** (the IR): specs and `*.examples.tsx` under `test/`. A tag and its factory give the same IR, and every compilable `@example` is mirrored by an `example()`.
- **east-ui-components, e3-ui-components** (the renderers): vitest DOM tests beside the code (`src/**/*.dom.test.tsx`) and node specs under `test/`. A rule several components share is tested exhaustively once, in its layer, and each component runs the layer's shared check (a `*.test-utils.ts` such as `shared/save-held.test-utils.ts`). The editing core's proof (`src/editing/`) sets the bar.
- **A visual change has two halves** (`libs/east-ui/CLAUDE.md`): measure it, with an invariant in the showcase's responsive suite, and look at it, reading screenshots of each state at each width. `east-ui-e2e` draws a surface over a real e3 server when you need to see real reads; nothing in it runs in CI.

## 7. Verify: locally, then CI

**Always `make`** (`docs/conventions/MAKEFILE_TARGETS.md`), never `npm run`. Some `STANDARDS.md` checklists still say `npm run test`: `make` supersedes them. Raw pnpm is for adding a dependency or isolating one package while debugging.

```bash
make build       # ALWAYS before test: tests resolve imports through each package's dist/
make test
make lint
cd libs/<lib> && make build && make test && make lint    # one lib while iterating
cd libs/<lib> && make help                               # the lib's own targets
```

- **A stale `dist/` fakes regressions.** `dist/` is built locally and lags the source you pulled, so a half-built tree throws errors in files you never touched. When a build or test fails in a file you did not edit, suspect the tree first: `make clean && make build`, and `make install` for a dependency not yet fetched.
- **Prove a failure is not yours in a clean worktree off main**, never with `git stash`: the stash is shared by every worktree of the checkout.
- **east-c and east-py replay exported IR.** `make test-export` first, then `cd libs/east-c && make test-east-c` or `cd libs/east-py && make check`, through make, which sets the corpus paths (`paths.mk`).
- **Integration tests** (east-node-io, east-py-io) need Docker: `make services-up`, or `make test-all` for the whole sweep.
- **east-ui's suite is large and CI runs it in groups**: `make test-group GROUP=…` and `make test-responsive SHARD=n/total` run one group or shard locally (`libs/east-ui/CLAUDE.md`).
- **Every platform.** CI runs east, east-node, east-c, east-py, e3 and create on Linux, macOS and Windows (under Git Bash), and the runners on Linux arm64 too. Assume no Linux-only path, `/tmp`, or shell.

**CI: every check a pull request gets, and what a red one means.** Main requires three statuses: `all checks`, the `Design Gate`'s `gate` and `Proof (editing)`'s `editing proof`. `all checks` stands for every workflow your changes start, so no lint, test or gate is optional, and none runs for a change it is not about.

| Check | Runs when | A failure means |
|---|---|---|
| `all checks` | every pull request | a workflow your changes start failed (red), or is running or has not started (pending). Its description names which; `node scripts/pull-request-checks.mjs <n>` says it now (`PULL_REQUEST_CHECKS.md`) |
| `Test <lib>` | a path in its filter changed (§1) | that lib's build, tests or lint, on one of its platforms |
| `Lint TypeScript`, `Lint tooling`, `Lint Python` | east-py-datascience's TypeScript; a tooling package or any plain-JavaScript file; any python file | a lint finding in code no lib's test workflow lints |
| `Lint coverage` | a code file changed, or what decides which files a lint reads | a code file is read by no lint, or TypeScript is linted without types (`make lint-coverage`) |
| `Plugin Artifacts` | a `SKILL.md`, `reference/**`, `*.examples.ts(x)`, codegen or plugin file changed | the committed example index is stale (§8), or a plugin does not assemble |
| `Version Drift Check` | every pull request | a version, a wire-compatibility table or a native source list drifted, or a lint rule has no row in `EAST_RULES.md` (`make check-version`). Never fix it by editing a version |
| `Release` › `validate-release` | `libs/**` or `scripts/**` changed | the release dry-run on three platforms could not build, pack, publish to its local registry or install what you changed |
| `Proof (editing)` › `editing proof` | every pull request | you changed a file the editing core's proof reads: label the pull request `proof:editing` and wait for the proof, which takes hours |
| `Restricted Terms` | every pull request, issue, comment and review | a restricted term is in a title, a body, a commit message, an added line or a path. It says where, never the term |
| `Design Gate` | every pull request, and again when its description is edited | it changes a renderer's `.tsx` or a theme file in east-ui-components or e3-ui-components, and its description has no `Design gate` section answering the gate's four steps (§9). It says which step, and what to paste |

Watch them with `gh pr checks <n> --repo elaraai/east-workspace --watch`, and fix a red check on the same branch.

## 8. Sync docs, skills and the index

- **Public API changed:** its doc comment, its `*.examples.ts(x)`, and the lib's `SKILL.md` where the decision tree now routes somewhere new, in the form `docs/conventions/SKILLS_STANDARD.md` sets. A lib's `SKILL.md` and a catalog skill back the published plugins, so an edit changes what every agent does: get the owner's yes first.
- **A README, `CLAUDE.md`, `STANDARDS.md` or convention doc your change made stale:** the same pull request. A new make target goes in the lib's `help` and in `MAKEFILE_TARGETS.md`.
- **Any `*.examples.ts(x)` touched:** regenerate and commit the one generated file that is committed.
  ```bash
  make -C libs/east-plugin index      # libs/east-plugin/index.json: commit it
  make -C libs/east-plugin package    # assembles both plugins, for the plugin tests
  ```
  The index is built from east, east-node, east-py-datascience and east-llm as built, with `libs/east-py` synced. Nothing else generated is committed: the plugins are assembled at build time under `libs/east-plugin/marketplace/` (ignored), and a release publishes them.
- **A lint rule added, renamed or dropped**, in TypeScript, python or C: its row in `docs/conventions/EAST_RULES.md`, which asks the same mistake of the other two languages. Each gap is closed or written down there with its reason; `make check-version` fails until the rule has its row.
- **A new workflow a pull request starts** is named in `.github/workflows/pull-request-checks.yml`'s list, or `all checks` never hears that it finished (`PULL_REQUEST_CHECKS.md` §2).
- **A new plugin-native skill** is a directory: `libs/east-plugin/skills/<name>/SKILL.md`, a line in the root `CLAUDE.md`'s list and a row in each plugin README's skill table. It feeds no index.

## 9. Branch → commit → pull request

Build and verify first. **Commit and push only when the user asks**, and never merge without their yes.

- **Start from today's main**, in a worktree of its own (`git worktree add ../<slug> -b <branch> origin/main`) or a clean checkout, never on a branch left from earlier work. Told to continue on an open pull request's branch, stay on it.
- **Branch:** `elaraai/<type>/<slug>`, as in `elaraai/fix/e3-statestore-windows-rename-retry`. Never commit to main.
- **Commit:** Conventional Commits scoped by package: `fix(e3-core): …`, `feat(e3-ui): …`, `test(east-ui-showcase): …`, `docs(east-plugin): …`. End with the attribution trailer your own harness gives you; never copy a model's name out of a document, this one included.
- **Pull request:** the title is the commit's subject. The body says why and what changed; for a bug, the cause; **the layer changed and what runs on it**; for anything drawn, a `## Design gate` section with the gate's four steps numbered, each saying what it found (`EAST_UI_DESIGN_GATE.md` › What the pull request says; the `Design Gate` check fails without it); what you ran and what it showed; what is not in this change; a task list of the checks still open (CI, a look by hand); and `Closes #<n>`. Note what you searched in §2.
- **This repository is public.** No customer or person, no private deployment, host or address, and no link into a private system, in an issue, a pull request, a commit message, code or a fixture. Use a neutral example. `Restricted Terms` fails the pull request otherwise.

```bash
git switch -c elaraai/fix/<slug> origin/main
git commit            # message as above
gh pr create --repo elaraai/east-workspace --title "fix(<package>): …" --body "… Closes #<n>"
```

## Common traps

- **A new browser-local platform function does not reach `ui()` tasks by itself.** An interactive platform function in east-ui-components registers itself when its module loads, which needs the two re-exports `east-ui-components/CLAUDE.md` › Platform function registration describes. That is enough for east-ui's own previews and specs. e3-ui-components draws a `ui()` task through two explicit lists that do not read that registry: `scopedPlatforms` in `src/components/UITaskPreview.tsx` and `defaultPlatformImplementations` in `src/hooks/useDatasetValue.ts`. Leave the impl out of either and the task throws `Platform function 'X' is not available`, only inside an e3 `ui()` task, so component tests pass and the gap ships. Add `...MyImpl` to both (a browser-local impl unscoped; a data, function or record bind through its manifest-scoped builder in `UITaskPreview.tsx`), then check that `grep -rn "MyImpl" libs/east-ui/packages/e3-ui-components/src` hits both files.
- **"No checks reported", or `all checks` pending with nothing running, means the pull request conflicts with main.** No workflow runs until it merges cleanly. The committed example index is the usual file: merge main, regenerate the index (§8), push.
- **An empty diagnostics list is not a pass** unless `east_status` reports the server ready for that package (§3). A python package with no `.venv` above it is reviewed by nothing.
- **A component's test passing proves one example.** A rule that several components follow is proved in its layer, over every case, or it is not proved (hard rule 5).

## Do NOT

- **Bump a version.** Every `@elaraai/*` package, the python packages and the native binaries share one version, and only the `Release` workflow moves it.
- **Edit `e3-cloud`**: it is a separate, closed repository. A fix reaches it after a release here and its own lockstep update; say so in the pull request.
- **Build past the issue's scope**, or re-derive a fix the issue already specifies.
- **Silence a diagnostic**, mock the filesystem in an e3 test, or edit a plugin skill without the owner's yes.
- **Leave a pull request red or conflicting.** Bring it to green and say what it still needs.

## Related skills

- **east-design**, **east-project**: building *with* East, the opposite direction from this skill.
- **east**, **e3**, **east-node-std**, **east-node-io**, **east-py**, **east-py-std**, **east-py-io**, **east-py-datascience**, **east-ui**, **e3-ui**, **e3-ui-cli**, **e3-create**: the per-package skills. Load the one for the lib you are changing.
- **The documents this skill routes to:** the root `CLAUDE.md`; `docs/conventions/{EAST_TS_INTEROP,EAST_PY_INTEROP,EAST_C_INTEROP,EAST_RULES,EAST_UI_PROP_PATTERNS,EAST_UI_DESIGN_GATE,EXAMPLES_AUTHORING,MAKEFILE_TARGETS,PULL_REQUEST_CHECKS,PYTHON_OPTIONAL_DEPS,SKILLS_STANDARD,BROWSER_FLOOR,BEAST2_WIRE_VERSION,WIRE_MIGRATION,E3_BACKEND_SEAMS,EAST_CODEGEN}.md`; and each lib's `STANDARDS.md` and `CLAUDE.md`.
