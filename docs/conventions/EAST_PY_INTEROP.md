# East ↔ Python interop rules

**Applies to:** any Python code that produces or consumes East values
(`east-py`, `east-py-std`, `east-py-io`, `east-py-datascience`,
`east-py-llm`).

These rules exist because East values have *runtime representations* and
*semantics* that do not match plain Python intuition:

- East has a **total ordering** on every type (including `Float`, with `NaN`
  placed deterministically); Python `<` / `>` / `sorted` / `==` do not honour it.
- East variants are `EastVariant` objects, not `{"type", "value"}` dicts.
- East `Struct`/`Option`/container values require structural validation at a
  Python↔East boundary, or they corrupt downstream.
- East `Integer` is **i64** (a Python `int` is arbitrary-precision — math that
  exceeds i64 diverges); East `Float` is **f64**.
- The eager value methods are a thin facade over the native **east-c** builtins;
  re-implementing a builtin in Python is a maintenance + divergence hazard.

Violating these causes silent type drift, NaN/ordering bugs, integer overflow
mismatches, and variant-tag confusion. Each section has **Do** / **Don't**.

---

## 1. Use East comparisons, not raw `<` / `==` / `sorted`

`compare_for` / `equal_for` / `less_for` (and `make_east_key` for sorting) from
`east` compute East's total order; raw Python operators do not (NaN handling,
mixed types, type-specific rules).

### Do
```python
from east import compare_for, equal_for, less_for, make_east_key, FloatType, IntegerType

less_for(FloatType)(a, b)
equal_for(IntegerType)(x, y)
arr.sort()                              # EastArray.sort already uses East order (ArraySort)
sorted(py_list, key=make_east_key(FloatType))   # when you must sort a plain list
```

### Don't
```python
a < b                                   # Python float compare — wrong NaN/-0.0 placement
sorted(list(arr))                       # Python default ordering — wrong for floats/NaN/mixed
x == y                                  # use equal_for(T) for East equality semantics
json.dumps(a) == json.dumps(b)          # compares two texts: raises on a decoded East value, and differs with key order
```

---

## 2. Build variants with `variant()` / `some` / `none` — never a dict

East variants are `EastVariant` objects. A hand-rolled `{"type": ..., "value":
...}` dict is **not** a variant (`is_east_variant` rejects it, and it won't
marshal). This mirrors the workspace-wide "never hand-roll variants" rule.

### Do
```python
from east import variant, some, none, match
v = variant("rgb", {"r": 1, "g": 2, "b": 3}, Color)   # validates the case + value
opt = some(5)                                          # / none
match(opt, {"some": lambda b, x: x + 1}, default=0)    # a handler is a BODY: the block first
opt.unwrap_or(0)                                       # the option accessors are on the value too
```

### Don't
```python
{"type": "some", "value": 5}            # not an EastVariant
```

---

## 3. Eager methods marshal to east-c — never reimplement a builtin in Python

The value methods (`sort`, `map`, `concat`, set-algebra, dict-merge, …) and the
`East.<Type>` namespaces delegate to the native east-c builtins. Do **not**
reimplement a builtin's algorithm in Python — east-c is the single, tested
source of those semantics. The callback ops (`map`/`filter`/`reduce`/`group_*`)
are no exception: the lambda is an East function BODY — captured once, compiled,
and run inside east-c per element, with no Python in the loop. A body East
cannot express raises at build time naming the binding; there is no
per-element-Python fallback behind it.

### Do
```python
arr.sort()                              # ArraySort, in east-c
s1.union(s2)                            # SetUnion, in east-c
East.String.upper_case(s)               # StringUpperCase, in east-c
arr.map(lambda b, r: r.price * r.qty)   # a body — the block first; the loop runs in east-c
```

### Don't
```python
EastSet(t, sorted(set(a) | set(b)))     # reimplementing SetUnion in Python — drift risk
"".join(sorted(s))                      # bypasses east-c String semantics
```

---

## 4. Validate / coerce at the Python↔East boundary

Values crossing into East (platform-function inputs/outputs, constructed data)
must conform to the declared type, or they corrupt downstream with a cryptic
error. Use the coercion layer; let `@East.platform_function` validate outputs.

### Do
```python
from east import coerce_to, assert_value_of
items = coerce_to(raw_rows, ArrayType(LineItem))   # int→Float, dict→Struct (reordered), …
assert_value_of(result, output_type)               # path-pinpointed EastTypeError on mismatch

@East.platform_function(inputs=[...], output=ArrayType(LineItem))   # validates the result for you
def f(...): ...
```

### Don't
```python
EastStruct({"price": 1})                # raw int where Float is declared — silent corruption
```

Integer-vs-Float is decided from the **declared type**, never inferred (Python
has no bigint/float split): a Float-intended `3` is coerced to `3.0`.

---

## 5. Scalars are plain Python; their builtins live on `East.<Type>`

East `Float`/`Integer`/`String`/`Boolean`/`DateTime` *are* the corresponding
Python types — you cannot attach methods to them, so their builtins are namespace
functions. Plain arithmetic that is bit-identical to East (e.g. `a + b` on floats)
is fine; use the namespace where semantics differ (i64 overflow, integer
division/remainder sign, transcendentals, string/datetime/regex/json).

### Do
```python
East.Float.sqrt(x)
East.Integer.divide(a, b)               # i64 truncating division (not Python //)
East.DateTime.print_formatted(dt, "YYYY-MM-DD")   # not print_format — a deprecated spelling
```

### Don't
```python
import math; math.sqrt(x)               # not guaranteed identical to East FloatSqrt
a // b                                  # Python floor division ≠ East IntegerDivide for negatives
```

---

## 6. Vector/Matrix: logical element vs runtime dtype

`EastVector`/`EastMatrix` carry a **logical** element type (`.element_type` —
`Float`/`Integer`/`Boolean`); the backing buffer (`.dtype`) may use any
compatible storage width (e.g. f32 for zero-copy torch interop). Reads promote
to the logical scalar; the bridge canonicalizes to the East storage width
crossing into east-c. The buffer is reached through the accessors — `to_numpy()`
(a read-only view by default) and `to_torch()` (a writeable copy) — never a raw
attribute.

### Do
```python
EastVector(FloatType, np.asarray(x, dtype=np.float32))   # f32 storage, logical Float — OK
mat.to_torch()                                            # the accessor, not a buffer attribute
EastMatrix(FloatType, model_output.numpy())               # no manual astype — bridge canonicalizes
```

### Don't
```python
EastVector(FloatType, np.array([1, 2], dtype=np.int64))   # int storage for a Float vector — rejected
```

---

## 7. Frozen values: value-`Is`, copy-first mutation

Task inputs always decode **deeply frozen** (and `load_frozen_value` /
`freeze_value` produce frozen values directly). The frozen flag lives on
the east-c value and is enforced by the native builtins the eager methods
delegate to — three semantics change, nothing else:

- **East `Is` compares frozen collections by value.** `Is` on two frozen
  Array/Set/Dict/Vector/Matrix values is deep value equality (the Blob
  precedent — a frozen collection is a value, not a mutable cell). A frozen
  `Ref` remains an identity cell. `equal_for` / `compare_for` / print /
  encode are unchanged.
- **Mutation raises** `cannot mutate a frozen value (task inputs are
  immutable) — copy first`. `.copy()` is the escape hatch.
- **A frozen function's captures are frozen with it.** One that changes a
  collection it captured raises as above, and one that assigns a variable it
  captured raises `cannot assign a variable that a frozen function captured
  (task inputs are immutable)`. Make the function anew from the values it needs.

---

## 8. What enforces this

Three things hold these rules, each catching what the one before cannot see:

- **east-py's own rules** (`east.diagnostics`, run by `east-py lint`, the
  flake8 and pylsp plugins and `east-py lsp`) read a file's syntax at edit
  time;
- **the build** refuses a body it cannot trace, in the words the rule used;
- **the runtime** checks a value where it crosses into East.

`make lint` in `libs/east-py` runs the rules over the whole lib
(`east-py lint packages scripts`), beside ruff over every python file in the
repo and mypy over each package's source, and CI runs the same. A finding is
fixed, never exempted: no `# noqa` for an East rule, no file lists. A rule
that flags correct code gets more precise, with a fixture for the case.

| § | At edit time (`east-py lint`) | At build or run time |
|---|---|---|
| 1 Comparisons | `no-host-comparison-on-east-values`: `<` `<=` `>` `>=` on a decoded variant or option. `no-comparison-by-json-text`: `==` `!=` between `json.dumps` of two values | The same comparison raises `TypeError`, and so does `json.dumps` of a decoded variant or collection |
| 2 Variants | `no-handrolled-variant`, `prefer-some-none` | `assert_value_of` refuses a dict where a variant is declared |
| 3 Builtins | `no-python-work` in an eager callback; `no-python-boolean` and `no-python-formatting` in a body | The build refuses python work in a callback: there is no per-element fallback behind it |
| 4 The boundary | none | `@East.platform_function` checks what it returns against its declared output, and names the path of a mismatch |
| 5 Scalars | `no-operator-fork` and `no-python-round` on an expression | The build refuses each |
| 6 Vector and Matrix | none | The constructor raises for a buffer that is not storage for the element type |
| 7 Frozen values | none | A mutation raises |

`tests/test_interop_enforcement.py` (east-py) holds this table: each rule it
names is a rule, and each refusal in its last column is raised. A rule added
here is asked of TypeScript and C too: `EAST_RULES.md` has a row for every
rule of the three languages, and a new one fails `make check-version` until
it has its row.

**The rules over python's own handling of East values** are a named set,
`HOST_VALUE_RULES`: `prefer-some-none`, `no-handrolled-variant`,
`no-host-comparison-on-east-values` and `no-comparison-by-json-text`,
TypeScript's `hostValueRules` by its python spelling. A walk holds a
**test tree** — what sits under a directory
named `tests` or `test` — to that set alone. A test that pins one of the
build's refusals writes the refused body, and the build judges every body a
test builds, so the rules that mirror a refusal stay off it; a variant written
as a dict in a test is as wrong as one in the source. A variant of your own
with a case called `none` or `some` is written with its type,
`variant("none", None, Dropout)`, which is how the rule tells it from an
Option.

**What nothing holds.** python source gives a rule no types: `a == b`,
`sorted(xs)` and `math.sqrt(x)` read the same whether their operands are East
values or not. So three things rest on this page and on review:

- §1's equality and ordering of decoded **floats and collections**. `==`
  between two decoded arrays holding a `NaN` is `False` where `equal_for(T)`
  is `True`, `0.0 == -0.0` is `True` where East tells them apart, and
  `sorted` leaves a `NaN` where it finds it;
- §3 outside a callback: a builtin re-implemented in plain python over
  decoded values;
- §5 outside a body: `math.sqrt` or `//` on a decoded scalar.
