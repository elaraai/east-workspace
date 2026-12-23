// A compact "author to the rules up front" cheat-sheet, injected at session /
// subagent start so an agent writes idiomatic East BEFORE the preemptive
// `<east-code-review>` (and the editor language server / ESLint `east/east-rules`)
// start flagging it. One `avoid … → use …` line per rule.
//
// One line for every rule in libs/east-diagnostics/src/rules, and none for a
// rule there is not: scripts/test/rule-table.test.mjs holds both sheets to
// their registries (`make check-version`). The linter self-gates on East-ness
// (an East type/block, an `e3` construct, or an `@elaraai/*` import), so these
// only apply to actual East code.
export const EAST_RULES_CONTEXT: string = [
  "What the East linter checks — the editor language server, ESLint `east/east-rules`, and the preemptive `<east-code-review>` all run the SAME rule set, so author to these from the start. Inside an `East.function` / `$`-block, the code must be East all the way down:",
  "",
  "Host-vs-East (most common):",
  "- no-host-in-east-block — avoid host TypeScript inside a block (`a + b`, `cond ? a : b`, `a && b`, `arr[i]`, a JS `for`/`if` that builds IR, a TS helper/closure call, a `${x}` string template); use East instead: `a.add(b)`, `cond.ifElse(() => a, () => b)`, `a.and(() => b)`, `coll.get(i)`, `$.for(...)` / `data.map(($, x) => …)`, `East.str`.",
  "- no-module-scope-east-macro — avoid a module-scope TS helper that returns East IR or a composite string key like `(o, l) => `${o}|${l}``; make a real `East.function`, or model typed / nested East data.",
  "- no-compile-time-data-injection — avoid reading data at module load (`node:fs`, `readFileSync`, `JSON.parse`, `process.env`); load at runtime via `e3.input` / datasets / a platform task.",
  "- no-compile-time-seed-data — avoid computing an `e3.input` seed in host code (a Map filled by loops, `{ a: num(cfg.x) }`); pass a small literal / empty default and parse real data at runtime (`blob.decodeCsv` in a task).",
  "",
  "Bindings & values:",
  "- no-let-const-in-expression — avoid burying `$.let`/`$.const` mid-expression (a struct-field value, call argument, array element); declare it on its own line and reuse the binding.",
  "- no-redundant-east-cast — avoid a cast / generic / wrapper the East type already governs: `$.let(x as T, T)`, `$.let(new Map<K, V>(), DictType(...))`, `$.let(East.value(x, T), T)`; drop it.",
  "- prefer-explicit-east-type — avoid an under-determined `$.let([])` / `$.let({})` / `$.let(new Map())`; give the East type, e.g. `$.let([], ArrayType(IntegerType))`.",
  "- no-untracked-east-data — avoid a bare JS literal in an East-typed slot inside a block; bind it with `$.const`/`$.let`.",
  "- no-reinlined-east-binding — avoid reusing an East `Expr` held in a JS `const` across a block (it re-inlines per use); bind it once with `$.let`/`$.const`.",
  "- no-unexecuted-east-expression — avoid a bare East expression statement; execute it with `$(expr)` or bind it.",
  "",
  "Variants, types, imports, UI:",
  "- prefer-some-none — avoid `variant(\"some\", x)` / `variant(\"none\", null)`; use `some(x)` / `none`.",
  "- no-handrolled-variant — avoid a hand-rolled `{ type: \"x\", value: v }`; use `variant(\"x\", v)`.",
  "- no-east-namespaced-type — avoid `East.IntegerType`; import `IntegerType` and use it bare.",
  "- prefer-let-const-over-east-value — avoid `East.value(...)` inside a block; use `$.let`/`$.const`.",
  "- prefer-jsx-over-factory-call — in a `.tsx` file, avoid `Foo.Root(...)`; author the `<Foo>` tag.",
  "- no-relative-src-import — avoid importing another package via `../src` or `@elaraai/x/src`; use its published package name.",
  "",
  "Decoded East values in host code (a renderer, a runtime, a test) go through East's own utilities, never a JavaScript stand-in:",
  "- no-host-comparison-on-east-values — avoid `===` / `<` on decoded values and a comparator that subtracts them; use `equalFor(T)` / `compareFor(T)` (`Object.is(a, b)` where you mean the same object).",
  "- no-comparison-by-json-text — avoid `JSON.stringify(a) === JSON.stringify(b)` (the text depends on key order, drops `undefined`, and throws on a bigint); use `equalFor(T)(a, b)` for East values, the fields or a deep comparison for plain data.",
  "- no-host-print-of-east-values — avoid `String(x)`, `` `${x}` ``, `x.toISOString()`, `JSON.stringify(x)` on a Float, DateTime, Blob, struct, variant or collection; use `printFor(T)`, or the locale formatters for a person.",
  "- no-host-parse-to-east-values — avoid `BigInt(s)`, `Number(s)`, `new Date(s)`, `JSON.parse(s)` reading text into an East value; use `parseFor(T)` and act on its `success`.",
  "- no-js-type-dispatch-on-east-values — avoid `typeof x` / `x instanceof Date` on an East value; use `isValueOf(x, T)` or the variant's tag.",
  "- no-js-collection-for-east-collection — avoid a JS `Set` / `Map` keyed by structs, variants or DateTimes; use `SortedSet` / `SortedMap` with `compareFor(K)`.",
  "- no-handrolled-value-type-mirror — avoid a hand-written interface, an `as { type; value }` cast or a `*Like` stand-in for a decoded value; use `ValueTypeOf<typeof FooType>` and narrow on the tag.",
  "- no-struct-type-from-object — avoid `StructType(Object.fromEntries(…))` or an object whose field names are known only at run time; declare the fields as a list, `StructType([[name, type], …])`.",
  "",
  "Deploy and run-time failures that type-check clean:",
  "- no-cross-block-builder — avoid emitting through an OUTER block's `$` inside a nested callback (`xs.map((_$, x) => { $.let(…) })`); use the callback's own block.",
  "- require-runner-platforms — avoid an `e3.task` that calls project platform functions (`East.platform(\"proj.x\", …)`) with no `runner.platforms` `{ custom: … }` entry; declare it, or the task fails only when the dataflow runs.",
  "- no-duplicate-definition-name — avoid two e3 definitions of one kind sharing a name in a file; they collide at deploy.",
  "- no-build-time-clock — avoid `Date.now()` / an argless `new Date()` at module scope (the build's clock is baked into the program); author the constant, or read the clock at runtime.",
  "- no-inline-credentials — avoid a literal password / token / secret key in East or e3 source (IR is content-addressed and replicated); read it at runtime with `Env.get(\"NAME\")`.",
  "- require-example-returns — avoid an `example()` with no `returns` (unless it returns Null or a UI component); state what it returns, or its assertion passes whatever the function does.",
  "- no-state-outside-reactive — avoid east-ui `State.*` outside a `<Reactive>` builder; put it inside one, or the UI function is refused at deploy.",
  "- prefer-const-ui-callbacks — avoid an `East.function` handler written inline in a JSX prop (it is rebuilt each render); bind it once with `$.const`.",
  "- no-dynamic-bind-path — avoid a `Data.bind` / `State.bind` key computed from an East value; a bind key is a constant known when the IR is built.",
].join("\n");

// The python twin, covering `east.diagnostics` (`east-py lint`, the flake8
// plugin, the language server). Spelled in python: the block is `b`, not `$`;
// bodies take the block first; the strict expression surface (#625) REFUSES
// most of these at build time rather than merely discouraging them.
//
// One line for every rule in libs/east-py/packages/east-py/east/diagnostics/rules,
// held by the same test.
export const EAST_RULES_CONTEXT_PY: string = [
  "What the East python linter checks — `east-py lint`, the flake8 `EAS` codes and the language server all run the SAME rules, so author to these from the start. Inside an `East.function` body the code must be East all the way down, and most of these are BUILD-TIME REFUSALS said early, not style notes:",
  "",
  "Body shape (the strict surface):",
  "- body-takes-block-first — every body takes the block first: `lambda b, x: …` / `def f(b, x)`, never `lambda x: …`; the block is for statements, so `b.price` is not a field read.",
  "- no-statement-on-outer-block — inside a nested body use THAT body's block: `lambda b: b.assign(...)`, not `lambda _b: b.assign(...)` reaching outward.",
  "- no-discarded-expression — a bare expression statement is built and thrown away; append it with `b.do(...)` or return it.",
  "",
  "Python that cannot be traced (the build refuses these):",
  "- no-python-boolean — avoid `and` / `or` / `not` / `if` / `in` / `len()` / iteration / `int()` / `float()` over an expression; use `&`, `|`, `~`, `b.if_(...)` / `East.if_else(...)`, and the expression's own methods.",
  "- no-python-formatting — avoid f-strings / `str()` / `format()` / `%` over an expression; build strings with `+`, or `East.String.print(T, value)`.",
  "- no-operator-fork — avoid `//`, `%`, `**` and `a[-1]` on an expression; call `East.Integer.divide` / `remainder` / `pow`, and spell the element you mean.",
  "- no-python-round — avoid `round(x)` (ties-to-even); call `East.Float.round_half` / `round_floor` / `round_ceil` / `round_trunc`.",
  "- no-python-work — avoid an eager callback reaching for a module, an installed package, or a python `def` doing work; express it in East.",
  "- no-deprecated-alias — use the canonical spelling (e.g. `.reduce()`, not `.fold()`).",
  "",
  "Bindings & values:",
  "- no-let-const-in-expression — give `b.let` / `b.const` its own statement; don't bury a declaration inside an expression.",
  "- prefer-explicit-east-type — a bare python list / set / tuple in `b.let(...)` / `b.const(...)` cannot be lifted (the build refuses it, empty or not); pass the East type, e.g. `b.let([], ArrayType(IntegerType))`, or build it with `East.new_array`.",
  "- no-untracked-east-data — avoid a plain python literal local reaching an expression's method; bind it with `b.const(rows, Type)`.",
  "- no-redundant-east-cast — avoid `b.let(East.value(x, T), T)`; pass the value and type to `b.let` directly.",
  "- prefer-let-const-over-east-value — inside a body declare with `b.const(value, Type)` / `b.let`, not `East.value(...)`.",
  "- no-reinlined-east-binding — avoid reading a python local that holds an expression (`n = xs.size()`) more than once, or inside a per-element callback or a loop: each read re-evaluates it; bind it once, `n = b.const(xs.size())`.",
  "",
  "Variants & comparison:",
  "- prefer-some-none — avoid `variant(\"some\", x)` / `variant(\"none\", None)`; use `some(x)` / `none`.",
  "- no-handrolled-variant — avoid a `{\"type\": …, \"value\": …}` dict reaching East (a body, `East.value`, `coerce_to`, `array`); use `variant(\"Tag\", value, Type)` — the encoder needs what it constructs.",
  "- no-host-comparison-on-east-values — outside a body, never `<` / `>` a decoded variant or option: it raises TypeError; use `compare_for(T)` / `less_for(T)` (and `make_east_key(T)` for `sorted`). `==` is structural and fine.",
  "- no-comparison-by-json-text — avoid `json.dumps(a) == json.dumps(b)`: `json.dumps` raises on a decoded East value, and for plain data its text depends on key order; use `equal_for(T)(a, b)` for East values and `==` for plain python data.",
  "",
  "Build time vs runtime (python computing what East should declare):",
  "- no-build-time-clock — avoid `datetime.now()` / `time.time()` at module scope; author the constant, or read the clock at runtime (a platform function, or `east_py_std`'s `time_now()` in a body).",
  "- no-compile-time-data-injection — avoid `open()` / `json.load` / `os.environ` at module import when the result reaches East; load at runtime (an e3 input, a dataset, a platform function, `east_py_std`'s `env_get`).",
  "- no-inline-credentials — avoid a literal password / token; read it at runtime — `east_py_std`'s `env_get(\"YOUR_VAR\")` in a body, `os.environ` in a platform function — since IR is content-addressed and replicated.",
  "- no-module-scope-east-macro — avoid a module-scope helper a body calls to build IR, or to assemble a composite `f\"{a}|{b}\"` key; make it an `East.function`, or model typed / nested East data.",
  "- no-python-east-data — avoid assembling East rows with a module-scope comprehension or loop; write them out, or produce them at runtime.",
  "- no-python-string-building — avoid an f-string assembling an East string constant (a regex, a template, a key); spell the constant out.",
  "- no-derived-struct-fields — avoid declaring a type from another type's fields; a declaration is a wire format, so spell the fields.",
  "- no-python-data-work — avoid a python helper doing the parse / strip / null-check / coerce work on an expression a body hands it; express it in East.",
].join("\n");

/** The argument a start hook is run with a second time, to give the second sheet of a project in both languages. */
export const SECOND_SHEET = "second-sheet";

/** The cheat-sheet(s) for the detected language(s), one each — both, for a
 * project that is both. An unknown/empty language list falls back to
 * TypeScript, which is what a project with an `@elaraai/*` dependency and no
 * python is.
 *
 * The two do not fit in what one hook may say (`HOOK_TEXT_LIMIT`): given
 * together, Claude Code cut them to their first lines, and a project in both
 * languages started with the rules of neither. So a start hook gives the first
 * with its orientation, and is run again, with `SECOND_SHEET`, for the second. */
export function eastRulesSheets(languages: readonly string[]): string[] {
  const python = languages.includes("python");
  const typescript = languages.includes("typescript") || !python;
  return [...(typescript ? [EAST_RULES_CONTEXT] : []), ...(python ? [EAST_RULES_CONTEXT_PY] : [])];
}

/** The cheat-sheet(s) for the detected language(s), as one text. */
export function eastRulesContextFor(languages: readonly string[]): string {
  return eastRulesSheets(languages).join("\n\n");
}
