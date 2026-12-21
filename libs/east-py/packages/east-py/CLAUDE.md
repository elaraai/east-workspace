# east-py

Python runtime for the East programming language. The East type system lives
in python; everything that *executes* — IR compilation, the builtin library,
serialization — is the native **east-c** runtime, reached through Cython
bridges (`_eastc_bridge.pyx`, `runtime/_compiler_eastc.pyx`,
`serialization/_*_eastc.pyx`). No builtin is implemented in python.

East values are plain python data (`EastArray`, `EastDict`, `EastStruct`,
… plus `int`/`float`/`str`/`bool`/`datetime`) whose eager methods invoke the
east-c builtins; `East.function` builds East programs from python bodies.
Both are one vocabulary — **East function / expression / body / build /
capture**. There are no "kernels", "traces" or "push-downs" here: a test
(`tests/test_expression_builder.py`) pins that those spellings stay retired.

## Commands

`make build`, `make test`, `make test-file`, `make lint`, `make typecheck`,
`make check`, `make repl`, `make coverage`, `make bench`, `make build-cython`
from this directory. See
[`../../../../docs/conventions/MAKEFILE_TARGETS.md`](../../../../docs/conventions/MAKEFILE_TARGETS.md).

Pytest is run through uv against an editable install — a `.py` edit is live,
a `.pyx` edit needs `cd ../.. && make reinstall-east-py` (rebuilds the
extensions). A `pytest … | grep | tail` pipeline's exit code is `tail`'s:
read the summary line.

The corpus suites read the checkout's exported corpora and east-node CLI
(`EAST_TEST_IR_DIR`, `EAST_EXAMPLES_IR_DIR`, `EAST_NODE_CLI`), which the root
`paths.mk` supplies to every target here — so run them through make; a bare
`uv run pytest` runs the units and skips the corpus suites.

```bash
make test-file FILE="tests --ignore=tests/conformance"   # units + compliance
make test-file FILE="tests/test_stdlib.py -k round"      # one file / keyword
make test-file FILE=tests/conformance                    # IR round trip, ~1 min
```

## Architecture

### Two surfaces, one builtin

- **Values** (`east/types/values/`) — `primitives.py`, `collections.py`
  (`EastArray`/`EastSet`/`EastDict`), `structural.py` (`EastStruct`/
  `EastVariant`/`EastRef`), `tensor.py` (`EastVector`/`EastMatrix`),
  `guards.py`, `validation.py`, `_helpers.py`. An eager method calls its
  builtin through `_call_builtin`. Python scalars take no methods, so their
  builtins are the `East.<Type>` namespace functions, value first
  (`East.DateTime.add_days(d, n)`).
- **Expressions** (`east/expression/expr/<type>.py`, one file per type —
  `ArrayExpression`, `FloatExpression`, …) — the same method names, recording
  IR inside an `East.function` body. `_call_builtin` is dual-mode: on values
  it runs now, in a build it emits the `Builtin` node. The scalar namespaces
  and the stdlib are dual-mode the same way.
- **Callbacks** — a python lambda passed to an eager collection method
  (`xs.map(lambda b, x: …)`) is a body: `expression/capture.py`
  (`capture_callback`) builds it into an East function once (cached, #422)
  and east-c runs it. It builds or it raises; there is no interpreter
  fallback (#625).
- **Name parity** — `tests/test_ts_name_parity.py` reads the TypeScript
  sources (`libs/east/src/expr/*.ts`): every TS method exists on the
  expression class and on the eager class / scalar namespace; every
  python-only name is declared with its reason.

### Module layers

1. **`east/types/`** — `types.py` (`EastType` and the constructors),
   `type_of_type.py`, `ir.py` (IRType), `coercion.py`, `construct.py`, and
   `values/` above. `_values_cy.pyx` accelerates the struct/variant classes.
2. **`east/expression/`** — the builders. `function.py` (`East.function` /
   `asyncFunction`, strict: declared `out` required and enforced;
   `East.compile`), `platform.py` (`East.platform` declarations),
   `statements.py` (the block a body receives: `b.let`, `b.if_`, `b.for_`,
   `b.return_`, …), `control.py` (the expression forms `East.while_`,
   `East.for_`, `block`/`let`/`ref`/`try_catch`), `nodes.py`/`lift.py`/
   `finalize.py` (IR construction, lifting python values, the final IR —
   exactly what the body spells, with no optimisation pass, #1312; a build
   keeps its traced tree as a skeleton, and a call of a built function is a
   reference its finalize expands into the copy a call once made, #1459),
   `location.py` (authoring-frame source maps, #626), `naming.py`
   (authoring names for IR variables, #639: parameters from a body's
   signature, `b.let`/`b.const` bindings from the authoring file parsed
   with `ast`), `capture.py`,
   `project.py` (field masks for beast2 projection), `query.py` (`East.jq`,
   layer 11), `errors.py`, `helpers.py`. `libs/<type>.py` is the TypeScript `expr/libs` stdlib,
   ported body for body and built on first use (`LazyFunction`).
3. **`east/namespace.py`** — the `East` object: the scalar namespaces
   (`East.Float`, `East.Integer`, `East.String`, `East.DateTime`,
   `East.Boolean`), the tensor and collection constructors, the root
   helpers (`str`, `print`, `min`/`max`/`clamp`, the comparisons, diff/patch)
   and the builders above.
4. **`east/ir/`** — `builders.py` (IR node constructors), `analyze.py`
   (type checking, validation, async propagation).
5. **`east/runtime/`** — `compiler.py` over `_compiler_eastc.pyx` (compile
   IR in east-c, bind platform functions, `native_function_for` — the eager
   callbacks' native handles), `platform.py`, `builtin_signatures.py` (the
   builtin → type signature table), `memo.py`, `errors.py`.
6. **`east/codegen/`** — the IR → python printer (`printer.py`), the
   builtin spelling table (`spellings.py`) it shares with the compliance
   replay, so what the printer writes is what the replay executes (#627),
   and `doc.py`, the layout document algebra the source is written in
   (black's shape over prettier's model; pinned in `tests/test_codegen_doc.py`).
7. **`east/functions.py`** — cross-language functions (#628): the function
   manifest type, `East.export_functions` / `import_function` /
   `link_imports` (name for name with `libs/east/src/functions.ts`); the CLI
   is `east-py export-functions`. Contract: `docs/conventions/EAST_CODEGEN.md` §6.
8. **`east/serialization/`** — `beast2.py`, `json.py`, `csv.py`,
   `east_parser.py`/`east_printer.py` (East text), each over its `_*_eastc.pyx`.
9. **`east/datetime_format.py`**, **`east/utils/ordering.py`** (East's total
   order; `_ordering_cy.pyx`).
10. **`east/diagnostics/`** — the East rules at edit time (#638), the twin
    of `@elaraai/east-diagnostics`: `run_east_rules(source)` / `lint_paths`
    over the `ast`, one rule per file under `rules/`, numbered once
    (`EASnnn`). "One message, two moments": every rule's text is the
    build's refusal — read from the builder where it keeps the constant
    (`_BLOCK_FIRST`, the `#624` forks, `_trace_bail`, `_capture_error`),
    pinned against the raised exception otherwise. `scope.py` decides
    East-ness (a file that imports `east`), which callables are bodies
    (an `East.function` body and everything nested in it; an eager
    callback on an East-evidenced receiver) and which names hold
    expressions; the callback-method and statement-method names come from
    the spelling table and the `Block` class, the eager capture's builtin
    allowlist from `capture._allowed_global` — no hand lists — and a name
    imported from the standard library or an installed package is resolved
    (imported, fetched) and put to that same check; a user module's is the
    build's to tell. `HOST_VALUE_RULES` (`rules/__init__.py`) names the rules
    over python's own handling of East values, TypeScript's `hostValueRules`:
    a walk (`lint_paths`) holds a test tree to that set alone, and a new rule
    of the kind is added to it. Surfaces:
    `east-py lint`, the flake8 plugin and `east-py lsp` (east-py-cli).
11. **`east/query/`** — typed jq queries (#875; spec
    `libs/east/devdocs/QUERY.md`), each module the twin of its TypeScript
    namesake in `libs/east/src/query/`: `types.py`, the wire types; in `jq/`
    the lexer, parser and canonical printer (`lex.py`, `parse.py`,
    `print.py`; UTF-16 spans in `spans.py`), the checker (`check.py`, with
    `shapes.py`, `messages.py`, `regex.py`, `strftime.py`, and `catalog.py`
    over `_catalog.json`, which `make query-corpus` in `libs/east` writes)
    and the translator (`translate.py`, each builtin's rule in
    `translate_builtins.py`), which writes TypeScript's AST and lowers it
    with `ast_to_ir`'s rules (`lower.py`), so the two give the same IR;
    `evaluate.py` holds `evaluate_jq` and `QueryError`. `East.jq`
    (`east/expression/query.py`) translates in a build and emits a call of
    the `Query` builtin (#1041): the program as written and a root's input
    names (a `QueryCallType` constant) beside the translation, an East
    function of every input, which the builtin gives — every runtime
    implements it as any builtin. IR analysis (`east/ir/analyze.py`) holds a
    call to its query, and the printer prints it back as `East.jq` from its
    query. On
    values `East.jq` runs now. The corpus fixture holds them to TypeScript:
    `tests/test_query_corpus.py` (checked programs with their element types
    and multiplicities, diagnostics, translations and `Query` calls under
    `diff_ir`), `tests/test_query.py` (outputs over
    the fixture, the builtin), `tests/test_codegen_printer_jq.py` (every
    corpus call printed as `East.jq` and rebuilt), `tests/test_query_types.py`
    (the wire types' bytes, which the header of
    `libs/east/test/fixtures/query-corpus.beast2` carries) and
    `tests/test_query_catalog.py` (the catalog).

### Invariants

1. **Immutability.** `EastStruct` and `EastVariant` are frozen; `EastArray`,
   `EastSet`, `EastDict` and `EastRef` are mutable.
2. **Container ordering.** Sets and Dicts keep East's total order.
3. **Type-value correspondence.** Every East value carries its type
   (`arr.element_type`, `expr.east_type`, `type_of(value)`).
4. **Type-driven operations.** Parsing, serialization and the generic
   builtins take the target type explicitly.
5. **Operators only where python agrees with East** (#624): `//`, `%` and
   Integer `**`/`/` raise at build time naming the East spelling.
6. **Importing east loads neither numpy nor asyncio** (#1128). Every
   east-py unit is a process of its own and pays for what `import east`
   loads: the two were half of it. numpy is imported where a value needs it,
   a Vector or a Matrix or a numpy column, and an `isinstance` check against
   a numpy type asks `sys.modules` first; asyncio is imported where an async
   platform function runs. `tests/test_import_cost.py` pins both, and
   east-py-cli's `test_runner.py` pins a runner process.

## Cython

Every `.pyx` is a bridge to east-c (or an accelerator: `_values_cy`,
`_ordering_cy`). `setup.py` discovers all `.pyx` files; `make build-cython`
rebuilds them in place. `_tensor_bridge.pyx` is the only one that cimports
numpy, which makes its module import numpy as it loads: it holds the value
bridge's Vector, Matrix and numpy-column code, and `_eastc_bridge` imports
it the first time a value needs it (invariant 6). A `cpdef` is callable from python and Cython; class
swaps (`EastStruct = CyEastStruct`) happen in `types/values`, so test with
`is_east_struct()` / `is_east_variant()`, not `isinstance`.

## Type checking

mypy runs gradually typed (`disallow_untyped_defs = false`) — East is
dynamically typed at the boundary. See `pyproject.toml`. It is part of the
lib's `make lint`, and CI's (`Test east-py`).

## Tests

- `tests/test_*.py` — units, one file per concern (`test_stdlib.py`,
  `test_expression_*.py`, `test_ts_name_parity.py`, `test_codegen_spellings.py`,
  `test_eager_capture_matrix.py`, …); `tests/serialization/` for the codecs.
- **Compliance** — `test_compliance.py` runs the TypeScript-exported spec
  corpus (`EAST_TEST_IR_DIR`, the checkout's `tmp/east-test-ir`, from
  `cd libs/east && make test-export`)
  through east-c; `test_compliance_eager.py` + `eager_replay.py` replay the
  same corpus through the python surface, builtin by builtin, gated by an
  exact `KNOWN_DIFFS` pin that only ratchets down. A test named `… (x86-64)`
  pins an answer only x86-64 gives (a native library's own floating point,
  such as the bytes of an XGBoost fit); the east-c, east-py and east-node
  harnesses skip it on another architecture, reported as `[-]`, outside the
  counts (east-web-std's, which may run in a browser, cannot tell the
  architecture and runs every test).
- **Conformance** (`tests/conformance/`) — `build(print(IR)) ≡ IR` under
  east-c's normalizer for the corpus and for the exported examples
  (`EAST_EXAMPLES_IR_DIR`, the checkout's `tmp/east-examples-ir`, from
  `cd libs/east && make export-examples`); every corpus program also runs its compliance suite
  on the rebuilt IR and must agree with the original test by test.
  `EAST_CONFORMANCE_REQUIRED=1` fails instead of skipping when a corpus is
  missing (the per-OS CI sweep sets it). About a minute in all.
  `test_three_way_sweep.py` continues the round trip through TypeScript —
  IR₁ → python → IR₂ → `east-node transpile --rebuild` → IR₃, all equal
  under the normalizer — and needs the checkout's built east-node CLI,
  `EAST_NODE_CLI` (never `east-node` on PATH, a global link that may run
  another checkout's east); skips otherwise, `EAST_SWEEP_REQUIRED=1` in its
  own CI job. The
  contract and construct table: `docs/conventions/EAST_CODEGEN.md`.
- **Diagnostics** (`tests/diagnostics/`) — the rule corpus: for every rule
  an `ok.py` every rule leaves alone and a `bad.py` whose `# expect: <rule>`
  lines are exactly the diagnostics; "one message, two moments" builds the
  very source the rules read and pins the refusal's text against the
  diagnostic's. `make lint` in the lib runs `east-py lint packages scripts`
  (CI too): every rule over the sources, so the rules never flag the
  library's own code, and the host value rules over each test tree. The
  corpus is the one directory that walk passes over (`[tool.east-py]` in the
  lib's `pyproject.toml`). `tests/test_interop_enforcement.py` holds
  `docs/conventions/EAST_PY_INTEROP.md` §8, the table of what enforces each
  of that page's rules, to the rule registry and to the runtime's refusals.
- **No clocks in CI.** A test that asserts on elapsed time is
  `@pytest.mark.perf` and runs only under `EAST_PERF=1` (`make bench`);
  `tests/conftest.py` skips it otherwise. CI pins the mechanism a timing
  claim rests on (a counter, a decode plan, a call count), never the clock.
- `SKILL.md` is the `east:east-py` plugin skill — edit it as one document,
  never by grep-patching, and keep its decision tree exhaustive.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — lib-level overview.
- [`../../../east/CLAUDE.md`](../../../east/CLAUDE.md) — the TypeScript
  reference implementation; this package passes the same compliance suite.
