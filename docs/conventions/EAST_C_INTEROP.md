# East values in C

**Applies to:** any C or C++ that reads, builds, compares, prints or parses
East values: east-c's core, `east-c-std`, `east-c-cli`, `east-c-datascience`,
`east-c-llm`, their tests, and a platform package of your own.

An East value in C is a struct whose layout is public: `EastValue` and its
fields are in `east/values.h`, and code reads a scalar or walks an array
directly (`v->data.integer`, `v->data.array.items[i]`), as the bridges to
other runtimes do for every element. So the language stops nothing. What East
means by a value is in the runtime's own functions, and C that does the same
thing by hand gets it nearly right:

- East has one **equality and order** for every type. A float's `NaN` equals
  itself and `-0.0` is not `0.0`; C's `==` says the opposite of both.
- East's text for a float uses `.`, on every host. `strtod` and `printf` read
  and write whatever the process's `LC_NUMERIC` says, and under a comma locale
  `strtod("1.5")` is `1`, with no error.
- A Set's or Dict's arrays are **a cache of a tree** once the collection has
  outgrown them, and stale until they are synced.
- A value is **as long as its kind needs**: the collector's fields exist only
  on the kinds the collector tracks.

Each section has **Do** / **Don't**, and §7 says what holds each one.

---

## 1. Compare with `east_value_equal` and `east_value_compare`

`east_value_equal` and `east_value_compare` (`east/values.h`) are East's
equality and total order, for any two values of one type. Comparing the fields
of two values yourself is a second definition of both.

They call every two functions equal. Whether a value *changed* is what a patch
asks, and a patch keeps another function (#2165): `east_value_unchanged`, which
is `east_value_equal` but that two functions are the same only where they are
one program and captured the same values. It is TypeScript's `unchangedFor`.

### Do
```c
if (east_value_equal(a, b)) …
if (!east_value_unchanged(stored, next)) …          /* there is something to write */
if (east_value_compare(a, b) < 0) …                 /* a sorts before b */
if (strcmp(key->data.string.data, "id") == 0) …     /* a value against plain text is C's to compare */
if (v->data.float64 > 0.5) …                        /* and a float against a number */
```

### Don't
```c
if (a->data.float64 == b->data.float64) …                       /* NaN, -0.0 */
if (strcmp(a->data.string.data, b->data.string.data) == 0) …    /* stops at a NUL an East string may hold */
```

---

## 2. Read and write a float's text with `east_strtod_c` and `east_fmt_double`

`east_strtod_c` reads `.` as the decimal point under any locale;
`east_fmt_double` writes the shortest text that reads back as the same float,
as the other runtimes do. Neither reads the process's locale, and nothing in
the runtime changes it: `setlocale` moves every thread at once.

### Do
```c
char *end = NULL;
double seconds = east_strtod_c(text, &end);
char buf[32];
east_fmt_double(buf, sizeof buf, value);
```

### Don't
```c
double seconds = strtod(text, &end);        /* 1 for "1.5" under de_DE */
double ratio = atof(text);
snprintf(buf, sizeof buf, "%g", value);     /* "1,5" under de_DE, and not East's digits */
setlocale(LC_NUMERIC, "C");                 /* the host's, not the runtime's to set */
```

---

## 3. Read a Set or Dict through its functions

`east_set_len`, `east_set_at`, `east_dict_len`, `east_dict_key_at`,
`east_dict_val_at`, `east_set_visit` and `east_dict_visit` read a collection in
key order whichever store it is in. Only `src/values.c` touches the stores
(`items`, `keys`, `values`, `tree`, `dirty`, `cap`).

Reading by position collects a changed collection's arrays whole, at the first
read. A loop that may stop early reads it with an `EastOrderWalk` instead,
which costs what it reads.

### Do
```c
for (size_t i = 0; i < east_dict_len(dict); i++) {
    EastValue *key = east_dict_key_at(dict, i);
    EastValue *value = east_dict_val_at(dict, i);
    …
}

EastOrderWalk walk = {.of = dict};          /* or a Set, whose `value` is NULL */
EastValue *key, *value;
while (!found && east_order_walk_next(&walk, &key, &value))
    found = …;
east_order_walk_end(&walk);
```

### Don't
```c
for (size_t i = 0; i < east_dict_len(dict); i++)
    use(dict->data.dict.keys[i]);           /* the cache, stale once the Dict is a tree */
```

What a collection is *of* is not its store: `data.set.elem_type`,
`data.dict.key_type` and `data.dict.val_type` are read like any other field.

---

## 4. A value's collector header is the core's

The fields after `data` (`gc_next`, `gc_prev`, `gc_refs`, `gc_tracked`,
`gc_gen`, `iter_lock`) are allocated only for the kinds the collector tracks.
On a scalar they are past the end of the value. Outside the core, ask.

### Do
```c
if (east_value_is_tracked(v)) …
if (east_value_iter_locked(v)) …            /* a loop is reading it: do not mutate */
east_value_iter_lock(v);                    /* to read it in a loop that runs East code */
```

### Don't
```c
if (v->iter_lock > 0) …                     /* out of bounds when v is an Integer */
```

---

## 5. Write into a buffer by its size

`sprintf`, `vsprintf`, `strcpy`, `strcat` and `gets` write as many bytes as
their arguments are long. Text that comes from data — a field name, a
document, a path — is as long as its author made it.

### Do
```c
int len = snprintf(NULL, 0, "unexpected field \"%s\", got %s", name, raw);   /* size it */
char *msg = len < 0 ? NULL : malloc((size_t)len + 1);
if (msg) snprintf(msg, (size_t)len + 1, "unexpected field \"%s\", got %s", name, raw);

char path[PATH_MAX];
if (snprintf(path, sizeof path, "%s/%s.json", dir, name) >= (int)sizeof path) return false;   /* or refuse */
```

### Don't
```c
char *msg = malloc(128 + strlen(name));
sprintf(msg, "unexpected field \"%s\", got %s", name, raw);   /* `raw` was never counted */
```

---

## 6. A check that must run is not an `assert`

east-c is built as a Release build, by `make build` and by CI, and `-DNDEBUG`
compiles `assert` out with the expression inside it. A gate written with
`assert` passes whatever the code does. A test counts a failure and prints
what it expected; the runtime returns an error. `static_assert` is the
compiler's, and stays.

### Do
```c
static int failures = 0;
static void check(bool ok, const char *what)
{
    if (ok) return;
    fprintf(stderr, "FAIL: %s\n", what);
    failures++;
}
```

### Don't
```c
assert(btree_set(tree, &item) == NULL);     /* in a Release build: no call, no check */
```

---

## 7. What enforces this

Four things hold east-c's sources, each catching what the others cannot see.
`make build` and `make lint` in `libs/east-c` run them, the root's `make lint`
runs the lint, and CI runs the same (`Test east-c`, `Test east-c-datascience`,
`Test east-c-llm` and `Lint east-c`). A finding is fixed, never exempted: there is no comment
that silences an East rule, and no `NOLINT` for clang-tidy. A rule that flags
correct code gets more precise, with a test for the case.

| What | Where | Holds |
|---|---|---|
| **The compiler** | `make build`: `-Wall -Wextra -Wpedantic` and `EAST_C_WERROR`, on for `make build` and CI | A warning in east-c's own sources fails the build, under GCC (Linux, both architectures) and Clang (macOS), `east-c-datascience`'s and `east-c-llm`'s C++ included. Third-party sources keep their own warnings |
| **East's rules for C** | `make lint-sources`: `scripts/check-c-sources.mjs`, the rules in `scripts/lib/c-sources.mjs` | §1 to §6, in every `.c`, `.cc`, `.cpp` and header under `libs/east-c/packages` (below) |
| **clang-tidy** | `make lint-tidy`: the checks `libs/east-c/.clang-tidy` names, each an error | Bugs a compiler lets through: a `sizeof` of the wrong thing, swapped arguments, a `memset` with its arguments reversed, a loop that cannot end, a widening cast after the overflow. The C sources, each as the build compiles it |
| **The gates under ASan** | `make leak-check` (CI: `Leak check east-c`), `make fuzz` | What only running finds: an out-of-bounds read or write, a leak, a use after free |

`make lint-format` (clang-format) holds the sources' layout beside them.

**East's rules for C** read a source with its comments, strings and character
literals blanked, and match what is left by name:

| Rule | § | Refuses | The files that may |
|---|---|---|---|
| `value-compared-by-hand` | 1 | `strcmp`, `strncmp`, `memcmp` or `strcoll` over the bytes of two East strings; two `data.float64` either side of `==` or `!=` | `values.c` and `builtins/comparison.c`, where East's equality and order are written |
| `float-text` | 2 | `strtod`, `strtof`, `strtold`, `atof` | `values.c`, which `east_strtod_c` is in |
| `process-locale` | 2 | `setlocale` | the three gates that read a float under a comma locale |
| `collection-store` | 3 | `data.set.items`, `.tree`, `.dirty`, `.cap`; `data.dict.keys`, `.values`, `.tree`, `.dirty`, `.cap` | `values.h` and `values.c`, and the three gates that prove the stores |
| `collector-header` | 4 | `gc_next`, `gc_prev`, `gc_refs`, `gc_tracked`, `gc_gen`, `iter_lock` as a member | the core: `east-c/include/east/` and `east-c/src/` |
| `unbounded-write` | 5 | `sprintf`, `vsprintf`, `strcpy`, `strcat`, `gets` | none |
| `assert` | 6 | `assert` | none |

A rule's allowed files are listed with it, by path. A file allowed what it no
longer does fails the check too, so the lists stay what the sources are.
`scripts/test/c-sources.test.mjs` holds the rules: what each refuses, what it
passes, and that the repository's sources hold them. A new rule goes in
`scripts/lib/c-sources.mjs` with its cases in that test, and is asked of
TypeScript and Python too: `EAST_RULES.md` has a row for every rule of the
three languages, and a new one fails `make check-version` until it has its
row.

Four gates hold the faults these rules were written from, at run time:
`test_json_decode_error` (a decode error over an entry, a field name and a
case longer than any fixed buffer, the whole message compared),
`test_east_text`, `test_csv_reader` and `test_json_reader` (a float read and
written under a comma locale; each skips, saying so, on a host with none).

**What nothing holds.** The rules read text, not types, so they hold what a
name says by itself:

- §1 between values the rule cannot see as such: `a->data.integer ==
  b->data.integer` is right for an Integer and the rule passes it; two floats
  first copied into `double` locals and compared with `==` are not seen;
- §2's writing: a float printed with `%g` or `%.17g` rather than
  `east_fmt_double` (`east-c-datascience`'s `xgboost.cc` does, for a model's
  own text);
- a value's layout beyond §3 and §4: the fields are public, and a struct's
  `field_names` is `NULL` when it borrows its type's, which
  `east_struct_field_name` knows and a direct read does not;
- `builtins/comparison.c` holds a second copy of the equality and order
  `values.c` defines;
- the `atoi` family and an unchecked `sscanf`, and `p = realloc(p, n)`, which
  loses `p` when it fails: clang-tidy has a check for each
  (`bugprone-unchecked-string-to-number-conversion`,
  `bugprone-suspicious-realloc-usage`) and the sources do not hold them yet;
- MSVC's warnings, and clang-tidy over `east-c-datascience`'s and
  `east-c-llm`'s C++, which is compiled only where their libraries are fetched.
