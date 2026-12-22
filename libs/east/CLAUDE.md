# East

Core language: a statically + structurally typed, expression-based language
embedded in TypeScript. Compiles to serializable IR (the "narrow waist") and
runs on multiple backends (TS reference compiler, Python, C, future Julia).

## Structure

- `src/` — TypeScript source: types, expression builders, serialization, the
  reference JS compiler.
- `src/containers/` — JS runtime containers (sorted set / dict, variants).
- `src/expr/` — fluent expression builder.
- `src/serialization/` — JSON, Beast2, CSV, East text format.
- `src/compile/` — the reference compiler, IR to JavaScript closures
  (`ir.ts`, a module per node family, the builtins in `builtins/`). Control
  flow is compiled as values (`flow.ts`): a `return`, `continue` or `break`
  gives a signal where a value would be, and the statements around it give
  it back to the loop or function it is for, never throwing it. One walk of
  the IR as each compile starts says which nodes a signal can leave, so code
  with none runs without a check. Only under a node that computes a value
  from its children's — a call, a builtin or platform call, a constructor, a
  field read — is a signal thrown, and the nearest statement gives it back
  (`src/compile.control_flow.spec.ts`; the cross-runtime cases are the Block
  suite's). `make control-bench` times it, by hand, never in CI.
- `src/codegen/` — the IR → TypeScript printer (`East.toSource`; `printer.ts` —
  given `libraries`, a platform call prints as the library exports its
  declaration handle (`Compression.Tar.create`), else as a declaration named
  after the platform function; the handles `East.platform` returns carry
  their identity, `isPlatformDeclaration` —
  the builtin spelling table `spellings.ts` — whose per-slot `exprs` /
  `inferred` flags `spellings.spec.ts` checks against the surface's
  signatures with the compiler — `types.ts`, and `doc.ts`, the
  layout document algebra the source is written in — prettier's model,
  pinned in `doc.spec.ts`) and its round-trip spec over the hand-written
  cases, every exported example and the compliance corpus. Contract +
  construct table: `../../docs/conventions/EAST_CODEGEN.md`.
- `src/naming.ts` — authoring names for IR variables (#639): parameter
  names from a body's source and `$.let`/`$.const` binding names from the
  call site, both parsed by the TypeScript compiler (`typescript` is an
  optional peer; absent it, variables stay `_N`). python twin
  `east/expression/naming.py`. `docs/conventions/EAST_CODEGEN.md` §7.
- `src/functions.ts` — cross-language functions (`East.exportFunctions` /
  `importFunction` / `linkImports`, the manifest type); python twin
  `east/functions.py`; `e3.export` links; contract in
  `../../docs/conventions/EAST_CODEGEN.md` §6.
- `src/datetime_format/` — format specifiers, printers, parsers.
- `src/query/` — typed jq queries over East values (#875): the wire types
  (`types.ts`; python twins `east/query/types.py`), and in `jq/` the lexer,
  parser and canonical printer (`lexJq`, `parseJq`, `printJq`; node spans in
  `spans.ts`), whose round-trip law `test/query.parse.spec.ts` holds over the
  corpus and generated programs, and the checker (`checkJq` in `check.ts`:
  shapes and multiplicities in `shapes.ts`, every sentence it says in
  `messages.ts`, the builtin catalog — jq 1.8.1's builtins exactly, each with
  its typing rule and East definition — in `catalog.ts`, strftime tokens in
  `strftime.ts`), and the translator (`translateJq` in `translate.ts`, each
  builtin's rule in `translate-builtins.ts`): a checked program as ordinary
  East IR, typed from the checker's records (a node the checker's one record
  cannot serve is checked again for its input's type, `retype`). `East.jq`
  (`src/expr/query.ts`) translates at build time and emits a call of the
  `Query` builtin (#1041), which carries the program as written
  (`QueryCallType`) beside the translation and gives the translation — every
  runtime implements it as any builtin, and the printers print it back as
  `East.jq`; `evaluateJq` and `QueryError` (`src/query/evaluate.ts`) are the
  host entry.
  Normative spec `devdocs/QUERY.md` (§10 catalog, §12 diagnostics, §13
  deviations, §15 translation, §18 grammar and canonical text). The shared
  fixture (`test/query.fixture.ts`) and the corpus (`test/query.corpus.ts`)
  generate the checked-in `test/fixtures/query-fixture.beast2` and
  `query-corpus.beast2` (each case's output, and its translation's IR), which
  the other runtimes read; `make query-corpus` rewrites both, and QUERY.md
  §10's and §12's generated tables, and a spec fails while any of them is
  stale. A change to the translator changes the corpus's IR bytes: rewrite
  it. The type matrix (`test/query-types/`, `test/query.types.spec.ts`,
  QUERY.md §16.5) runs every shape of East type through every jq program
  its kind admits, judged by jq 1.8.1's recorded runs
  (`test/fixtures/query-types.json`: `make query-types`, with jq on the
  PATH) or by QUERY.md; `make query-types-tables` rewrites §16.5's tables.
  `make test-export` writes the query suites to `query-conformance/`,
  `query-types/` and `query-corpus/`, which every runtime's compliance leg
  runs.
- `test/` — compliance suite (serializes to IR; runs on any backend).
  `test/paged-weights.fixture.ts` generates the checked-in
  `test/fixtures/paged-weights.beast2`: a value of every kind with the
  decoded weight `src/serialization/beast2/v5/SPEC.md` ("The pager's cache")
  gives it, which every runtime's pager cache is held to (#1129); `make
  paged-weights` rewrites it, and its spec fails while it is stale.
- `eslint/browser-floor.js` — the lint rule `east-floor/browser-floor`,
  which this package and every other a browser runs lint with: East runs on
  iPhones back to iOS 16.4, so its source names no built-in newer than ES2023
  (`../../docs/conventions/BROWSER_FLOOR.md`). `src/containers/iterators.ts`
  is how the containers return the engine's own iterators where it has them.
  `test/floor/` is an engine with the newer built-ins taken away, which `make
  test-floor` runs the whole suite on (CI does, on Linux); its spec fails
  while TypeScript's library declares a built-in it does not account for.
- `eslint/any-ceiling.js` — the lint rule `east-any/ceiling`: this package
  holds no more `any` than it did, file by file. `eslint/any-ceilings.js`
  lists each file that holds some with how many; a number there only goes
  down (lint fails over it, and under it until it is lowered), a file that
  reaches none loses its line, and a file not listed holds none — so new
  code here is written without `any`, and none is added to old code.
  `eslint/ceilings.js` is how a ceiling is found and judged, which
  east-ui-components' `east-ui/recipe-styles` shares
  (`test/lint/any-ceiling.spec.ts`;
  `../../docs/conventions/EAST_TS_INTEROP.md` §11).
- `devdocs/` — living design docs (start with `SERIALIZATION.md`).
- `example/`, `contrib/` — experiments and scratch (per
  `[Scratch files in contrib/]` rule).

## Commands

`make build`, `make test`, `make lint` from this directory; `make
test-floor` runs the tests again on an engine with nothing newer than ES2023;
`make test-export` and `make export-examples` export the compliance corpus and the
examples as IR, into `EAST_TEST_IR_DIR` and `EAST_EXAMPLES_IR_DIR` — the
checkout's `tmp/east-test-ir` and `tmp/east-examples-ir`, which the root
`paths.mk` sets for every gate that reads them. See
`../../docs/conventions/MAKEFILE_TARGETS.md` for the full target list.

## See also

- `STANDARDS.md` — mandatory dev standards (TypeDoc, testing). Read before
  editing any public export.
- `SKILL.md` — authoring cheat-sheet for end-users; **matches the `east:east`
  plugin skill — DO NOT EDIT casually**.
- `devdocs/SERIALIZATION.md` — canonical reference for the type system,
  ordering, and serialization formats.
- `../../docs/conventions/EAST_TS_INTEROP.md` — TS↔East interop rules
  (`isValueOf`, `compareFor`, `variant`).
- `../../docs/conventions/EXAMPLES_AUTHORING.md` — the `*.examples.ts`
  pattern used by `test/`.
- `../../docs/conventions/EAST_CODEGEN.md` — IR ↔ source in both
  languages: the printers' contract, the construct mapping, the three
  round-trip suites (`src/codegen/codegen.spec.ts` reads the exported
  corpora from `EAST_TEST_IR_DIR` and `EAST_EXAMPLES_IR_DIR`, which make
  supplies; missing ones skip unless `EAST_CONFORMANCE_REQUIRED=1`).
