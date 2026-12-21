# Every East rule, in every language

**Applies to:** anyone adding, renaming or dropping a rule in East's
diagnostics for TypeScript (`libs/east-diagnostics/src/rules`), for Python
(`libs/east-py/packages/east-py/east/diagnostics/rules`) or for C
(`scripts/lib/c-sources.mjs`).

East is written in three languages, and a mistake one of them can make is
usually one another can make too: two values compared by hand, a float read
the host's way, a value built at build time and baked into a program. A rule
written for one language and never asked of the others leaves the same
mistake open there. This page lists every rule against every language, so
that each gap is either closed or written down.

`scripts/test/rule-table.test.mjs` holds the page: it reads the three
registries from their sources and fails when a rule has no row, a row names
no rule, or a cell says something the registries do not. `make check-version`
runs it, on every pull request.

---

## 1. How to read a cell

A row is one rule, under the name its registry gives it. Its cell for a
language says one of five things:

| Cell | Means |
|---|---|
| `yes` | The language has the rule, under this name |
| rule names | The language holds the same mistake under those names |
| `n/a:` and a key | The mistake cannot be made there |
| `unread:` and a key | It can be made there, and no rule can read it from the source: the reason says what holds it instead |
| `not yet:` and a key | It can be made there, a rule could read it, and none does. A gap |

§3 gives the reason behind each key.

---

## 2. The rules

### Inside an East body

| Rule | TypeScript | Python | C |
|---|---|---|---|
| `no-host-in-east-block` | yes | `no-python-boolean`, `no-python-formatting`, `no-operator-fork`, `no-python-round`, `no-python-work`, `no-python-data-work` | n/a: c-runs-programs |
| `no-python-boolean` | `no-host-in-east-block` | yes | n/a: c-runs-programs |
| `no-python-formatting` | `no-host-in-east-block` | yes | n/a: c-runs-programs |
| `no-operator-fork` | `no-host-in-east-block` | yes | n/a: c-runs-programs |
| `no-python-round` | `no-host-in-east-block` | yes | n/a: c-runs-programs |
| `no-python-work` | `no-host-in-east-block` | yes | n/a: c-runs-programs |
| `no-python-data-work` | `no-host-in-east-block`, `no-module-scope-east-macro` | yes | n/a: c-runs-programs |
| `body-takes-block-first` | n/a: ts-compiler-refuses | yes | n/a: c-runs-programs |
| `no-cross-block-builder` | yes | `no-statement-on-outer-block` | n/a: c-runs-programs |
| `no-statement-on-outer-block` | `no-cross-block-builder` | yes | n/a: c-runs-programs |
| `no-unexecuted-east-expression` | yes | `no-discarded-expression` | n/a: c-runs-programs |
| `no-discarded-expression` | `no-unexecuted-east-expression` | yes | n/a: c-runs-programs |
| `no-let-const-in-expression` | yes | yes | n/a: c-runs-programs |
| `no-redundant-east-cast` | yes | yes | n/a: c-runs-programs |
| `prefer-explicit-east-type` | yes | yes | n/a: c-runs-programs |
| `prefer-let-const-over-east-value` | yes | yes | n/a: c-runs-programs |
| `no-untracked-east-data` | yes | yes | n/a: c-runs-programs |
| `no-reinlined-east-binding` | yes | yes | n/a: c-runs-programs |
| `no-deprecated-alias` | n/a: ts-one-spelling | yes | n/a: c-runs-programs |
| `no-east-namespaced-type` | yes | n/a: py-east-has-no-types | n/a: c-runs-programs |

### Declaring a program: build time and run time

| Rule | TypeScript | Python | C |
|---|---|---|---|
| `no-module-scope-east-macro` | yes | yes | n/a: c-runs-programs |
| `no-compile-time-data-injection` | yes | yes | n/a: c-runs-programs |
| `no-compile-time-seed-data` | yes | n/a: py-declares-no-e3 | n/a: c-runs-programs |
| `no-python-east-data` | not yet: ts-host-computed-rows | yes | n/a: c-runs-programs |
| `no-python-string-building` | not yet: ts-built-string-constants | yes | n/a: c-runs-programs |
| `no-derived-struct-fields` | n/a: ts-derives-on-purpose | yes | n/a: c-runs-programs |
| `no-struct-type-from-object` | yes | n/a: py-struct-takes-a-list | n/a: c-struct-takes-arrays |
| `no-build-time-clock` | yes | yes | n/a: c-runs-programs |
| `no-inline-credentials` | yes | yes | n/a: c-runs-programs |
| `no-duplicate-definition-name` | yes | n/a: py-declares-no-e3 | n/a: c-runs-programs |
| `require-runner-platforms` | yes | n/a: py-declares-no-e3 | n/a: c-runs-programs |

### Decoded East values in host code

| Rule | TypeScript | Python | C |
|---|---|---|---|
| `no-host-comparison-on-east-values` | yes | yes | `value-compared-by-hand` |
| `no-comparison-by-json-text` | yes | yes | n/a: c-no-json-shortcut |
| `no-host-print-of-east-values` | yes | unread: py-no-types | unread: c-float-print |
| `no-host-parse-to-east-values` | yes | unread: py-no-types | `float-text` |
| `no-js-type-dispatch-on-east-values` | yes | unread: py-no-types | n/a: c-kind-on-the-value |
| `no-js-collection-for-east-collection` | yes | n/a: py-finds-keys-by-value | n/a: c-constructors-only |
| `no-handrolled-variant` | yes | yes | n/a: c-constructors-only |
| `prefer-some-none` | yes | yes | n/a: c-one-variant-constructor |
| `no-handrolled-value-type-mirror` | yes | n/a: py-no-static-value-type | n/a: c-one-value-type |

### UI

| Rule | TypeScript | Python | C |
|---|---|---|---|
| `prefer-jsx-over-factory-call` | yes | n/a: py-no-ui | n/a: c-runs-programs |
| `no-state-outside-reactive` | yes | n/a: py-no-ui | n/a: c-runs-programs |
| `prefer-const-ui-callbacks` | yes | n/a: py-no-ui | n/a: c-runs-programs |
| `no-dynamic-bind-path` | yes | n/a: py-no-ui | n/a: c-runs-programs |

### Packages and examples

| Rule | TypeScript | Python | C |
|---|---|---|---|
| `no-relative-src-import` | yes | n/a: py-imports-by-installed-name | not yet: c-private-includes |
| `require-example-returns` | yes | n/a: py-no-examples | n/a: c-runs-programs |

### The C runtime's own sources

| Rule | TypeScript | Python | C |
|---|---|---|---|
| `value-compared-by-hand` | `no-host-comparison-on-east-values`, `no-comparison-by-json-text` | `no-host-comparison-on-east-values`, `no-comparison-by-json-text` | yes |
| `float-text` | `no-host-parse-to-east-values` | n/a: host-number-text-ignores-locale | yes |
| `process-locale` | n/a: host-number-text-ignores-locale | n/a: host-number-text-ignores-locale | yes |
| `collection-store` | n/a: host-one-store | n/a: host-one-store | yes |
| `collector-header` | n/a: host-collects | n/a: host-collects | yes |
| `unbounded-write` | n/a: host-strings-sized | n/a: host-strings-sized | yes |
| `assert` | n/a: ts-assert-runs | not yet: py-assert-compiled-out | yes |

---

## 3. Why a rule has no form in a language

| Key | Kind | Reason |
|---|---|---|
| c-runs-programs | n/a | C authors no East program. east-c runs the IR the other two languages build, so a rule over the code of a body, a declaration, a component or an example has no C source to read |
| ts-compiler-refuses | n/a | TypeScript's compiler refuses it before any rule runs: a body's first parameter is typed as its block, so a body written without one, or reading a field off its block, does not compile |
| ts-one-spelling | n/a | The rule reads the older spellings python kept beside the TypeScript names (`.fold`, `.lower`, `East.Boolean.and_`). TypeScript has one spelling of each method |
| py-east-has-no-types | n/a | python's `East` has no type members: `East.IntegerType` raises `AttributeError` as the module loads |
| py-declares-no-e3 | n/a | An e3 package (`e3.input`, `e3.task`, `e3.record`) is declared in TypeScript. python writes the functions a package imports and declares none of it |
| ts-derives-on-purpose | n/a | TypeScript declares a struct from another's fields on purpose (a draft of a row, each field made an option), as a list that keeps their order: `EAST_TS_INTEROP.md` §12. The two languages' conventions differ here |
| py-struct-takes-a-list | n/a | python's `StructType` takes the list of fields only, and raises on a dict |
| c-struct-takes-arrays | n/a | C declares a struct type from an array of names and an array of types (`east_struct_type`), in their order: there is no unordered object to pass |
| c-no-json-shortcut | n/a | C has no one-call JSON printer to compare two values through: a value's only JSON text is East's own encoder's. `value-compared-by-hand` holds the comparisons C does write by hand |
| c-kind-on-the-value | n/a | A C value carries its kind (`type->kind`), and reading it is how C tells one value from another: there is no host type to ask in its place |
| py-finds-keys-by-value | n/a | python finds a key by its value, not by which object it is: an equal decoded struct, variant or `datetime` is found in a `set` or a `dict`, and `coerce_to` builds the East collection in East's order |
| c-constructors-only | n/a | A C value is made by the runtime's constructors (`east_variant_new`, `east_set_new`, `east_dict_new`): C has no literal and no collection of its own that could stand in for one |
| c-one-variant-constructor | n/a | C has one constructor for every variant, `east_variant_new`, and no shorter one for an option to prefer |
| py-no-static-value-type | n/a | A decoded value has no static type in python, and python has no `ValueTypeOf` to derive one from: a value is checked against its East type at run time (`assert_value_of`) |
| c-one-value-type | n/a | C has one type for every value, `EastValue`: there is no per-type mirror to write |
| py-no-ui | n/a | east-ui and e3-ui are authored in TypeScript. python has no component, `State` or binding to misuse |
| py-imports-by-installed-name | n/a | A python package is imported by the name it is installed under: there is no path into another package's source to import from |
| py-no-examples | n/a | `example()` is the TypeScript example harness. python has none: no `*.examples.py` is indexed |
| host-number-text-ignores-locale | n/a | JavaScript and python read and write a number's text the same under every locale (`Number(text)`, `float(text)`, `str(x)`): the process locale the C library reads is not theirs |
| host-one-store | n/a | A decoded Set or Dict is one collection in TypeScript and python (the language's own, East's `SortedSet` / `SortedMap`, or a proxy over east-c's): no second store sits behind it to be read stale |
| host-collects | n/a | TypeScript and python collect their own values: a decoded value has no collector header |
| host-strings-sized | n/a | A JavaScript or python string carries its length: there is no buffer to write past |
| ts-assert-runs | n/a | JavaScript has no build that compiles an assertion out: `node:assert` runs wherever it is called |
| py-no-types | unread | python source gives a rule no types: a decoded East value reads the same as any other value, so no rule can tell one is being printed, read from text or asked its type. The runtime checks a value where it crosses into East (`EAST_PY_INTEROP.md` §8, "What nothing holds") |
| c-float-print | unread | A float written with `%g` reads as any other `printf`. `east_fmt_double` is the function to call, and nothing refuses the other (`EAST_C_INTEROP.md` §7, "What nothing holds") |
| ts-host-computed-rows | not yet | TypeScript refuses host-computed data as an input's seed (`no-compile-time-seed-data`) and a file read as the module loads (`no-compile-time-data-injection`). Rows computed at module scope and read by a body are read by neither |
| ts-built-string-constants | not yet | A regex, a template or a key assembled by a template literal at module scope and read by a body is read by no TypeScript rule: `no-module-scope-east-macro` reads a helper that builds one, `no-host-in-east-block` an interpolation inside a body |
| c-private-includes | not yet | Nothing refuses a C package including another's private header by a relative path. No source does today: each package's public headers are under its `include/` |
| py-assert-compiled-out | not yet | python's `assert` is compiled out under `python -O`, as C's is under `-DNDEBUG`. ruff's `S101` reads one and is not among the rules `libs/east-py/pyproject.toml` selects |

---

## 4. Adding, renaming or dropping a rule

A rule goes into its registry with its row here in the same change: the test
fails without one. For each other language say `yes` where it has the rule
too, name the rules that hold the mistake there, or give the reason none
does. A reason is a key in §3, written once and cited by every cell it
answers; one no cell cites any more fails the test, so the list stays what
the table needs.

Say `not yet` where it is true. A gap written here is one a reader can see
and a later change can close; a reason bent to hide one is neither.

The cheat-sheets the agent plugins give a session
(`libs/east-plugin/lib/east-rules-context.ts`) carry one line for every
TypeScript rule and every Python rule, and the same test holds them: a rule
with no line, or a line naming no rule, fails.
