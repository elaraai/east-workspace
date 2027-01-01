# East ↔ TypeScript interop rules

**Applies to:** any TypeScript code that produces or consumes East values
(`@elaraai/east`, `@elaraai/east-node-*`, `@elaraai/east-web-std`,
`@elaraai/e3-*`, `@elaraai/east-ui`, `@elaraai/east-ui-components`,
`@elaraai/e3-ui`, `@elaraai/e3-ui-components`, `@elaraai/e3-ui-cli`,
`@elaraai/east-py-datascience`'s TypeScript).

> **HARD RULE:** an East value is printed, read, compared, ordered, collected
> and typed through East's utilities — never a JavaScript stand-in — and
> tested over real, decoded East values.

These rules exist because a decoded East value is an ordinary JavaScript
value whose meaning JavaScript does not know:

- An `IntegerType` value is a `bigint`; a `FloatType` value is a `number`,
  which East prints `5.0` where JavaScript prints `5`.
- A `DateTimeType` value is a `Date`. East prints and reads it in UTC with
  no zone (`2026-06-29T00:00:00.000`); JavaScript's `new Date(text)` reads a
  zoneless date-time in local time.
- A variant (an option is one) is `{ type, value }` carrying East's
  `[variant_symbol]` brand — the mark East tells a variant by. A literal
  with the same two fields lacks it.
- A struct is a plain object. A `SetType` / `DictType` value is a `Set` /
  `Map`, or East's `SortedSet` / `SortedMap`.
- East has a total ordering on every type (including `Float`, with `NaN`
  placed deterministically) — JS `<` / `>` / `===` do not honour it.

Each of these type-checks clean when it goes wrong, and the result is silent:
a value printed so East cannot read it back, text read in the wrong
timezone, a struct key that never finds its entry, a sort that misplaces
`NaN`. Each section below has **Do** / **Don't** examples, and §11 names the
lint rule that enforces each.

---

## 1. Use `isValueOf(value, Type)` — not `typeof` or `instanceof`

`isValueOf` is the canonical runtime type check for East values. It
inspects the value against the East type, not its JS runtime type.

### Do

```ts
import { isValueOf, IntegerType, StringType, NullType, variant } from "@elaraai/east";

function convertNative(value: unknown) {
    if (isValueOf(value, NullType))    return variant("Null",    null);
    if (isValueOf(value, IntegerType)) return variant("Integer", value);  // bigint
    if (isValueOf(value, StringType))  return variant("String",  value);
    return variant("Null", null);
}
```

A value whose type is already known needs no check at all: narrow a variant
on its tag (`v.type === "Integer"`).

Two questions are not JavaScript's, and stand:

- `x instanceof Expr` asks East whether `x` is an expression of a program or
  a value: a factory asks it of an input that may be either.
- A value not yet known to be anything — what a loader hands back as
  `unknown` — may be asked what it is before it is read as that:
  `assert.ok(loaded instanceof SortedMap)`. Cast first and the question is
  asked of a value already called a `SortedMap`, which tells nothing.

### Don't

```ts
// WRONG — asks JavaScript, not East, what the value is
if (typeof value === "bigint") return variant("Integer", value);
if (typeof value === "string") return variant("String",  value);
if (value instanceof Date)     return variant("DateTime", value);
```

---

## 2. Use `compareFor` / `equalFor` / `lessFor` — not raw `===` / `<` / `>`

East defines a *total order* on every type. Raw JS operators are wrong
for two reasons: they mishandle `NaN` (any comparison returns `false`,
breaking sorts) and they don't compose across BigInt / number mixing.
`===` on a struct, a variant, a DateTime or a Set compares which object it
is: two equal values are never `===`.

### Do

```ts
import { compareFor, equalFor, lessFor, IntegerType } from "@elaraai/east";

const cmpInt = compareFor(IntegerType);
arr.sort(cmpInt);

const eqInt = equalFor(IntegerType);
if (eqInt(a, b)) { /* ... */ }

const ltInt = lessFor(IntegerType);
if (ltInt(a, b)) { /* ... */ }
```

For sorted containers, **always** pass `compareFor(KeyType)` to
`SortedMap` / `SortedSet` — the entries (or values) first, the comparator
second:

```ts
const m = new SortedMap([[2n, "b"], [1n, "a"]], compareFor(IntegerType));  // good
const s = new SortedSet([], compareFor(IntegerType));                      // good — empty
const bad = new SortedMap([], (a, b) => /* hand-rolled */);                // BAD — drift, no NaN handling
```

### Don't

```ts
if (a === b) { /* WRONG — fails for BigInt vs number, fails for structs */ }
arr.sort((a, b) => a - b);  // WRONG — overflows BigInt, mis-orders NaN
if (JSON.stringify(a) === JSON.stringify(b)) { /* WRONG — compares two texts, not two values */ }
```

Two values' JSON text is not the values. It differs with the order an
object's keys were set in, so two equal values compare unequal; it drops
`undefined` and writes `NaN` as `null` and a `Map` or a `Set` as `{}`, so two
unequal values compare equal; and `JSON.stringify` throws on a `bigint`, which
is what an Integer decodes to. `equalFor(T)` compares two East values whatever
their TypeScript types say of them. Plain data (a manifest, a style object) is
compared by its fields, or deeply: `isDeepStrictEqual` from `node:util`, or a
test's `assert.deepEqual` / `toEqual`. A value's text kept in a `const` and
compared with another's later is the same comparison. A text held against a
string written out checks the text itself, and stands.

### The same object: `Object.is`

Some code means identity, not equality: a memo or a cache asking "is this
the very object I already had?" — a fold that hands back its input
untouched when nothing folds, a value from `useDataStable` that changes
identity only when its data does. Write that as `Object.is(a, b)`, which
says so to the reader and to the lint. It is never a way to compare data:
two values decoded, built or folded separately are never the same object.

```ts
const folded = foldHeatArm(own, period, ordinal, w);
if (!Object.is(folded, own)) heatArms.set(row.key, folded);   // good — "did the fold hand back a new arm?"
```

### Values that carry functions: `equivalentFor`

`equalFor` treats every pair of functions as EQUAL — the right answer for
data. It is the wrong one for a render memo or a cache key over a value that
carries callbacks: a closure that captured new data compares equal to the old
one, and the memo or cache serves stale output. `equivalentFor(T)` is
`equalFor` everywhere except on functions, which it compares by IR and
captured values (a host function without IR only to itself).

```ts
import { equivalentFor } from "@elaraai/east";

const rootEqual = equivalentFor(PlanRootType);   // memo comparer over a value with callbacks
```

A renderer uses both: `equivalentFor` for its memo (a changed callback must
re-render), `equalFor` for anything that resets local state (a changed callback
must not wipe what the user typed) — east-ui-components' `useValueSync` /
`useDataStable` gate on it.

### Whether a value changed: `unchangedFor`

A change to save, a draft against the row it began from, a conflict: these ask
what a patch asks, and a patch keeps another function (#2165). Neither of the
two above answers that. `equalFor` drops the change, and `equivalentFor` calls a
function changed that was only written and read back, since its locations
differ. `unchangedFor(T)` is `equalFor` everywhere except on functions: two are
the same where they are one program, wherever it was written and whatever East
named its variables, and captured the same values.

```ts
import { unchangedFor } from "@elaraai/east";

const rowUnchanged = unchangedFor(RowType);
if (!rowUnchanged(original, drafted)) { /* there is something to save */ }
```

For a type that holds no function the three give one answer. In an East program
the question is the patch itself: `East.diff(was, is).hasTag("unchanged")`.

---

## 3. Use `variant()` / `some()` / `none` — never build a variant by hand

A variant is `{ type, value }` plus East's `[variant_symbol]` brand, and a
literal with the same two fields does not carry it. East tells a variant by
the brand: `isVariant` and `isValueOf` reject the literal, and `East.value(x, T)`
— the door every value takes into an East program or a factory — throws
`Expected variant but got object` (untyped, it reads the literal as a struct).
The paths that only read the two fields (printing, comparing, encoding) let
it through, so a hand-built value works until it reaches one that checks —
and a test comparing whole values fails on it (§10).

### Do

```ts
import { variant, some, none, type option } from "@elaraai/east";

const v = variant("Integer", 42n);
const present = some(42n);
const absent  = none;
```

### Don't

```ts
const v = { type: "Integer", value: 42n };       // WRONG — no brand
const present = { type: "some", value: 42n };    // WRONG
const absent  = variant("none", null);           // WRONG — `none`, and `some(x)` for the other arm
```

This rule is **absolute** — there is no scenario where a hand-built variant
is correct, in source or in a test.

One `none` is not an Option's: a case of a variant that has other cases
beside it (a pooling mode's `none` beside `full`, a path's `some` step).
`none` would build the same value and name it an Option it is not. Build it
with `variant("none", null)` where its type says what it is, a typed slot or
`ValueTypeOf<typeof PoolingType>`, so the reader and the lint can tell:

```ts
const modes: ValueTypeOf<typeof PoolingType>[] = [variant("none", null), variant("full", null)];
const config = { pooling: some(variant("none", null)) };   // an Option, holding the mode `none`
```

---

## 4. Use `$.let(value, Type)` / `$.const(value, Type)` — not `East.value()`

Inside `East.function(...)` blocks, declare variables with `$.let` (mutable)
or `$.const` (immutable) and pass the East type as the second argument.
`East.value()` is the older API and obscures the type at the call site.

### Do

```ts
import { East, ArrayType, IntegerType } from "@elaraai/east";

East.function([], IntegerType, ($) => {
    const xs = $.const([1n, 2n, 3n], ArrayType(IntegerType));   // good
    const acc = $.let(0n, IntegerType);                          // good (mutable)
    return xs.reduce(($, a, x) => a.add(x), acc);
});
```

### Don't

```ts
const xs = East.value([1n, 2n, 3n]);   // avoid — type erased at call site
```

---

## 5. Callbacks pulled from East structs: memoize and unwrap

When a renderer or factory receives an `option<Fn>` callback from a
`SubtypeExprOrValue` style field, extract with `getSomeorUndefined` and
memoize the result:

```ts
const onClickFn = useMemo(() => getSomeorUndefined(value.onClick), [value.onClick]);
```

Then defer execution to outside the render path (UI rule, but the
extraction pattern is universal):

```ts
if (onClickFn) queueMicrotask(() => onClickFn(arg));
```

See `libs/east-ui/packages/east-ui-components/CLAUDE.md` for the full
interactive-state renderer pattern.

---

## 6. Frozen values: value-`Is`, copy-first mutation

Task inputs always decode **deeply frozen** (and any code can produce a
frozen value via the `frozen` decode option). Three semantics change for
frozen values, nothing else:

- **East `Is` compares frozen collections by value.** `isFor(T)` on two
  frozen Array/Set/Dict/Vector/Matrix values is deep value equality (the
  Blob precedent — a frozen collection is a value, not a mutable cell). A
  frozen `Ref` remains an identity cell. `equalFor` / `compareFor` / print /
  encode are unchanged.
- **Mutation throws** `cannot mutate a frozen value (task inputs are
  immutable) — copy first`. `.copy()` is the escape hatch.
- **A frozen function's captures are frozen with it.** One that changes a
  collection it captured throws as above, and one that assigns a variable it
  captured throws `cannot assign a variable that a frozen function captured
  (task inputs are immutable)`. Make the function anew from the values it needs.

Check frozenness with `isFrozenValue(v)` — never `Object.isFrozen`, which
misses typed arrays (they cannot be frozen and carry a WeakSet brand
instead) and pager-backed lazy values.

---

## 7. Print and read through East

JavaScript prints and reads East values its own way: a Float `5` for East's
`5.0` (and `0` for `-0.0`), a DateTime in local time or with a `Z`, a Blob as
`1,2,3`, a struct or variant as `[object Object]` or as JSON East cannot read
back. Reading is worse: `BigInt("")` is `0n` and `BigInt("0x10")` is `16n`,
`Number("")` is `0`, and `new Date("2026-06-29T00:00:00")` is local time.

### Do

```ts
import { DateTimeType, FloatType, parseFor, printFor } from "@elaraai/east";

const printAt = printFor(DateTimeType);
const key = printAt(row.at);                    // "2026-06-29T00:00:00.000" — East's text, UTC

const readAt = parseFor(DateTimeType);
const read = readAt(text);                      // East's text in, a result out
if (read.success) onChange(read.value);         // act on success; `read.error` says why not
```

- East's text — a key, a DOM attribute, anything read back — is
  `printFor(T)` and `parseFor(T)`.
- Text for a person prints in the viewer's language through the locale
  formatters (east-ui-components' `useFormatters()` / `formatters(locale)`),
  never through `printFor`.
- A String, an Integer and a Boolean print the same either way.
- A number written as a CSS length (`` `${w}px` ``) is style the browser
  reads, not a print: JavaScript's number is right there, and East's `5.0` or
  a German `1.234,5` would be wrong.
- Text written in the source is its author's: `new Date("2026-06-29T00:00:00Z")`
  is fine. A zoneless date-time handed to `new Date` is not — it reads in
  local time.

### Don't

```ts
const key = `${row.x}`;                    // WRONG — `5` where East prints `5.0`
const at = row.at.toISOString();           // WRONG — a `Z` East never prints
const blob = JSON.stringify(row);          // WRONG — JSON East cannot read back
onChange(BigInt(input.value));             // WRONG — "" is 0n, "0x10" is 16n
const when = new Date(input.value);        // WRONG — a zoneless date-time reads local
```

---

## 8. Collect through East

A `SetType` / `DictType` value is a JavaScript `Set` / `Map` when its keys
are primitives — `new Map([["a", 1n]])`, `new Set([1n])` is East's idiom
for String, Integer, Float and Boolean keys. A JavaScript collection looks a
key up by identity, though, so a key that is an object — a struct, a
variant, a DateTime, a Blob — needs East's own collection, ordered by the
key type:

### Do

```ts
import { SortedMap, SortedSet, compareFor } from "@elaraai/east";

const byMachine = new SortedMap([[{ machine: "press", shift: 2n }, 1980n]], compareFor(MachineKeyType));
const days = new SortedSet([row.at], compareFor(DateTimeType));
```

### Don't

```ts
const byMachine = new Map([[{ machine: "press", shift: 2n }, 1980n]]);   // WRONG — an equal struct never finds it
const days = new Set([row.at]);                                         // WRONG — an equal Date never finds it
```

Until #968 lands, a plain `Set` / `Map` built out of East order is walked
in insertion order by some TypeScript paths (compiled loops, `printFor`,
`compareFor`, the beast2 v4 encoder). Build a primitive-keyed collection in
East order, or as a `SortedSet` / `SortedMap`, where its order is observable.

---

## 9. Type decoded values from the East type

A decoded value's TypeScript type is `ValueTypeOf<typeof FooType>` — never a
hand-written mirror. A mirror drifts the moment the East type gains a field
or an arm, with no compiler complaint: a renderer's hand-rolled `ConfigValue`
silently missed three new config fields this way.

### Do

```ts
import { type option, type ValueTypeOf } from "@elaraai/east";

type SliceStateValue = ValueTypeOf<typeof SliceStateType>;
type PlanRootValue = ValueTypeOf<typeof Plan.Types.Root>;

// Narrow a decoded union on its tag — the arms' types come with it.
if (root.rows.type !== "paged") throw new Error(`expected a paged canvas, got its ${root.rows.type} arm`);
const source = root.rows.value;

declare function page(offset: bigint, limit: bigint): option<readonly Row[]>;
```

### Don't

```ts
const paged = root.rows as { type: string; value: Record<string, unknown> };  // WRONG — hides the real type
interface StateLike { range: { type: string; value: unknown }; search: string } // WRONG — a mirror that drifts
```

---

## 10. Test over real, decoded values

A test's fixtures are East values, so everything above holds in tests too —
and a test built from hand-shaped stand-ins passes against code that would
fail on the real thing.

- Type every fixture `ValueTypeOf<…>` (or build it with the package's typed
  helper, like east-ui-components' `sliceConfig(…)`): the compiler then
  checks every field. A partial fixture once hid a missing `fieldHints` the
  engine tolerated, until the engine stopped tolerating it.
- Compare whole values. `expect(ref).toEqual(variant("run", { row, run: "b214" }))`
  compares East's brand too, so a hand-built `{ type, value }` coming back
  from the code under test fails the assertion — reading `.type` and
  `.value` field by field does not catch it.
- Narrow a decoded union on its tag instead of casting it
  (`if (ui.type !== "Plan") throw …`).
- Write instants as East prints a DateTime and read them with East's parser
  (the Plan tests' `timeAt("2026-06-29T00:00:00")`), not with `new Date`.
- Assert identity with `toBe` / `Object.is` only where the code promises
  the same object (§2).

---

## 11. What enforces this

`east/east-rules` (`@elaraai/eslint-plugin-east`) runs the host-value rules
— its exported `hostValueRules` — at `error` in `make lint`. Each rule
recognises an East value by where its type comes from (a `ValueTypeOf`
struct, a `[variant_symbol]` member, a `SortedSet` / `SortedMap`, or a
field, payload or element read out of one), never by a name list, and East's
`StructType` by its import. One reads no type at all:
`no-comparison-by-json-text` flags two JSON texts compared, whatever was
printed.

| Where | Over |
|---|---|
| e3 (`libs/e3`) | every package's `src`, and the integration tests' |
| east-ui | source and tests, with `any` refused beside the rules |
| e3-ui | source and tests, with `any` refused beside the rules |
| east-ui-components | source and tests, and the tools beside them: `scripts`, and the build and test configs; with `any` refused in each beside the rules, and in the snapshot harness and the dev page |
| e3-ui-components | source and tests, and the tools beside them: `scripts`, and the build and test configs; with `any` refused in each beside the rules, and in the harnesses (`snapshot`, `standalone-export`) |
| e3-ui-cli | `src`, where its specs sit beside the source; the browser app's entry (`app`); the specs' fixtures (`test`); with `any` refused in each beside the rules |
| east-ui-showcase, e3-ui-showcase, east-ui-e2e | every TypeScript file, with `any` refused beside the rules |
| east-node-std, east-web-std | source and tests, with `any` refused beside the rules |
| east-node-io | source, tests and `scripts`, with `any` refused beside the rules |
| east-node-cli | `src`, where its specs sit beside the source, with `any` refused beside the rules |
| east-py-datascience's TypeScript, east-llm | `src`, and the tests and examples under `test`, with `any` refused beside the rules |
| The tooling: east-diagnostics, eslint-plugin-east, east-plugin, east-claude-plugin, east-codex-plugin, create | every TypeScript file, tests among them, with `any` refused beside the rules |

The rules are silent in `libs/east` itself: they tell East code by its
import of `@elaraai/east`.

A package that runs the rules declares `@elaraai/eslint-plugin-east` as a
`workspace:*` dev dependency (e3 declares it once, at `libs/e3`, beside the
one eslint config its packages share; the tooling packages share the root's
`eslint.config.mjs`, and the root `package.json` declares it for them).
Each lib's `make lint` builds the rules first — east-diagnostics, then the
plugin, which loads them from its dist — so a rule changed in the checkout is
the rule linted with. A change to either runs every one of these lints in
CI: each lib's own workflow, `Lint TypeScript` for east-py-datascience's and
east-llm, which no job of `Test east-py` lints, and `Lint tooling` for the tooling
packages.

The rules read a value's type, so a value typed `any` is one they cannot
see: only `no-comparison-by-json-text`, which reads none, holds it. e3, the
tooling packages, east-node-cli, east-node-std, east-node-io, east-web-std,
east-py-datascience's TypeScript, east-llm, east-ui, e3-ui, e3-ui-cli,
east-ui-components, e3-ui-components, the two showcases and east-ui-e2e
refuse `any` (`@typescript-eslint/no-explicit-any`), in their sources and
their tests. `libs/east`, whose type
machinery was written with it, holds its count instead (`east-any/ceiling`,
`libs/east/eslint/any-ceiling.js`): each file that holds `any` is listed
with how many in `libs/east/eslint/any-ceilings.js`, lint fails when a file
goes over its number and, until the number is lowered, when it falls under
it, and a file not listed holds none. So the count only falls, and new code
there is written without it. What takes its place is the
type East already declares: an expression of any type is an `Expr`, a type
value an `EastTypeValue`, a program loaded from a file what its loader
returns. A block of any function is taken at its own type
(`<Ret>($: BlockBuilder<Ret>)`): a block is typed by what its function
returns and no one type takes every block, so code that only declares and
emits into the block it is given, and never returns from it, holds it with
that left out, through one helper (east-py-datascience's `blockOf`). A helper
that hands back an expression of a type its caller names is declared over
that type and written over `EastType`, which TypeScript can follow (the same
file's `widenExpr`, an overload). A `catch` clause's variable is `unknown`,
and `thrownMessage(err)`
(`@elaraai/east`) gives what it says: an error's message, or the text of
anything else thrown. What a driver gives — a column of a row, a field of a
document — is `unknown` too, typed by the driver's own types where it has
them and by the check that is made of it where it has not: east-node-io's
`isNativeValueOf(value, T)` asks `isValueOf` (§1) and leaves the value typed
as what it was found to be. A test's stand-in for a handle is typed as the
handle (`ValueTypeOf<typeof Slice.Types.Bind>`), so it answers every
primitive the handle has, and a renderer's value in a test is the renderer's
whole value, built by a helper that fills what the test does not name
(§10; east-ui-components' `src/slice/slice.dom.test.tsx`). A handle or a
function over any value type is named by its East type, which is plain data:
an expression of the handle's struct over `EastType` takes every handle
(e3-ui's `BoundSource`), and `FunctionExpr<EastType[], O>` every function
that returns `O` (`ui()`), where the handle's own type (`BoundValue<T>`,
whose methods take a `T` as well as give one) is a different type for each
`T`. A type that only asks another's shape names `EastType` where it means
any (`F extends DictType<EastType, StructType>`). A factory given rows of
any type holds them as an array over `EastType`, and each accessor over
them with its row's type left out, once, where the rows come in (east-ui's
chart: `erasedRows`, `erased`): its signature holds the accessors to the
rows, and its body reads what each gives from the expression. An option
given by its name or as a value is resolved against its type (east-ui's
`resolveTag`), and a primitive wrapped as a literal is built under the name
of its East type (`literalCase`), each arm holding the value at the type its
name says.
A plain-JavaScript file has no types at all: the root's `eslint.config.mjs`
lints every one in the repo for JavaScript's own faults (`lint:js`,
`MAKEFILE_TARGETS.md` §3), and no East rule can read it.

| Section | Rule |
|---|---|
| §1 | `no-js-type-dispatch-on-east-values` |
| §2 | `no-host-comparison-on-east-values`, `no-comparison-by-json-text` |
| §3 | `no-handrolled-variant`, `prefer-some-none` |
| §7 | `no-host-print-of-east-values`, `no-host-parse-to-east-values` |
| §8 | `no-js-collection-for-east-collection` |
| §9, §10 | `no-handrolled-value-type-mirror` |
| §12 | `no-struct-type-from-object` |

A finding is fixed, never exempted: no file lists, no disable comments. A
rule that flags correct code gets more precise, with a spec for the case.

A rule added here is asked of Python and C too: `EAST_RULES.md` has a row
for every rule of the three languages, and a new one fails
`make check-version` until it has its row.

`eslint --fix` (a package's `lint:fix`) makes one of these fixes itself:
`prefer-some-none`'s, where the type the call lands in says Option. It
writes `some(x)` / `none`, the value East defines them as, and adds the name
to the file's import. Where no type says (a value bound with a one-argument
`$.let`, say) the call is a finding all the same and the edit is a
suggestion in the editor, since the call may be the `none` of a variant that
is not an Option (§3). Every other fix is a suggestion too: it changes what
the code says.

---

## 12. Declare a struct's fields as a list where they are known only at run time

A struct's fields are in the order it declares them, and the order is part
of its type: its type value, its beast2 bytes and every runtime's IR keep
it. A JavaScript object cannot hold every order: it lists a name like an
integer (`"2024"`, `"10"`: an array index) before every other, in numeric
order, wherever it was written. So `StructType({ … })` takes an object only
where its names are written out and none is like an integer, and refuses
one that names such a field (#1574). A struct whose fields are known only at
run time — another struct's, mapped or filtered; a row's columns; a query's
keys; a pivot by year — is declared as a list, which keeps any order.
`Object.entries(T.fields)` lists a struct type's fields in its own order, so
a struct mapped or filtered from another keeps it.

### Do

```ts
import { FloatType, OptionType, StructType } from "@elaraai/east";

const PivotType = StructType(years.map((year) => [year, FloatType] as const));   // "2023", "2024", … in their order
const DraftType = StructType(Object.entries(RowType.fields).map(([name, type]) => [name, OptionType(type)] as const));
const Mixed = StructType([["b", FloatType], ["10", FloatType]]);                 // "b" first, as declared
```

### Don't

```ts
const PivotType = StructType(Object.fromEntries(years.map((year) => [year, FloatType])));   // WRONG — refused for "2024"
const Mixed = StructType({ b: FloatType, "10": FloatType });                               // WRONG — refused: "10" cannot keep its place
```

---

## 13. Quick reference

| Operation | Correct API | Don't |
|---|---|---|
| Runtime type check | `isValueOf(v, T)`, or the tag `v.type` | `typeof v`, `instanceof` |
| Equality | `equalFor(T)(a, b)` | `a === b`, `JSON.stringify(a) === JSON.stringify(b)` |
| The same object (memo, cache) | `Object.is(a, b)` | `a === b` on East values |
| Memo / cache key over a value with functions | `equivalentFor(T)(a, b)` | `equalFor(T)` (every function compares equal) |
| Whether a value with functions changed (a draft, a save, a conflict) | `unchangedFor(T)(a, b)` | `equalFor(T)`, `equivalentFor(T)` |
| Less-than | `lessFor(T)(a, b)` | `a < b` |
| Sort comparator | `compareFor(T)` | hand-rolled `(a,b)=>...`, `a - b` |
| Construct variant | `variant("Tag", data)` | `{ type: "Tag", value: data }` |
| Construct option | `some(x)` / `none` | `{ type: "some", value: x }`, `variant("some", x)` |
| Print East's text | `printFor(T)(v)` | `String(v)`, `` `${v}` ``, `v.toISOString()`, `JSON.stringify(v)` |
| Print for a person | the locale formatters | `String(v)`, `toLocaleString()` |
| Read text | `parseFor(T)(text)`, then `success` | `BigInt(text)`, `Number(text)`, `new Date(text)`, `JSON.parse(text)` |
| Set / Dict keyed by a struct, variant or DateTime | `new SortedSet(xs, compareFor(K))`, `new SortedMap(entries, compareFor(K))` | `new Set(xs)`, `new Map(entries)` |
| Decoded value's type | `ValueTypeOf<typeof T>`, narrowed on `.type` | `{ type: string; value: … }` casts, `*Like` mirrors |
| A struct whose fields are known at run time | `StructType(entries)`, `StructType(Object.entries(T.fields).map(…))` | `StructType(Object.fromEntries(…))`, `StructType(anObject)` |
| Test assertion | `toEqual(variant(…))` over real values | reading a hand-built value field by field |
| Declare expr var | `$.let(v, T)` / `$.const(v, T)` | `East.value(v)` |
| Frozen check | `isFrozenValue(v)` | `Object.isFrozen(v)` (misses typed arrays, lazy values) |
