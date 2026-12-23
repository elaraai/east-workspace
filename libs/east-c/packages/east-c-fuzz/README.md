# east-c fuzz targets

libFuzzer targets for the decoders that read bytes from outside a program:
beast2, JSON, East text, CSV and beast v1. Each is built with clang under
AddressSanitizer and UndefinedBehaviorSanitizer, over an east-c built for
coverage.

| Target | Source | Input | Decoder |
| --- | --- | --- | --- |
| `fuzz_beast2_auto` | `fuzz_beast2.c` (mode 0) | a beast2 blob | `east_beast2_decode_auto` |
| `fuzz_beast2_ir` | `fuzz_beast2.c` (mode 1) | a beast2 blob of IR | `east_beast2_decode_ir` |
| `fuzz_text` | `fuzz_typed.c` (mode 0) | type line, newline, East text | `east_parse_value_len` |
| `fuzz_json` | `fuzz_typed.c` (mode 1) | type line, newline, JSON | `east_json_decode_with_error` |
| `fuzz_csv` | `fuzz_typed.c` (mode 2) | type line, newline, CSV | `east_csv_decode_len_with_error` |
| `fuzz_beast2_typed` | `fuzz_typed.c` (mode 3) | type line, newline, beast2 | `east_beast2_decode`, `east_beast2_decode_full` |
| `fuzz_beast_v1` | `fuzz_typed.c` (mode 4) | type line, newline, beast v1 | `east_beast_decode` |

A type line is the East text of a type value, read with `east_type_type` and
turned into the type by `east_type_from_value`, so it can name a recursive
type:

```
.Recursive .wrapper (id=1, inner=.Struct [(name="value", type=.Integer), (name="children", type=.Array .Recursive .ref 1)])
```

A line that is no type value is read by `east_parse_type`, the reader of the
CLI's `--type`, so `.Dict (key=.String, value=.Float)` is a type line too.

## Build

```bash
cd libs/east-c
cmake -S . -B build-fuzz -G Ninja -DCMAKE_C_COMPILER=clang \
  -DCMAKE_BUILD_TYPE=RelWithDebInfo -DEAST_BUILD_FUZZERS=ON
cmake --build build-fuzz --target fuzz_beast2_auto fuzz_beast2_ir fuzz_text \
  fuzz_json fuzz_csv fuzz_beast2_typed fuzz_beast_v1
```

`EAST_BUILD_FUZZERS` (off by default) builds every east-c target with
`-fsanitize=address,undefined -fsanitize=fuzzer-no-link`, and each target
here with `-fsanitize=fuzzer`. The hardening flags (`EAST_HARDENING`) are left
to the sanitizers in this build.

## Run

Set `UBSAN_OPTIONS=print_stacktrace=1:halt_on_error=1`, so an undefined
behaviour report stops the run as an ASan report does (UBSan otherwise prints
and goes on).

Replay — every file of a target's corpus run once, nothing explored:

```bash
./build-fuzz/packages/east-c-fuzz/fuzz_json -runs=0 -timeout=25 -rss_limit_mb=2048 packages/east-c-fuzz/corpus/json
```

Explore — mutate the corpus for a while. Pass a scratch directory first, so
what the fuzzer finds is written there and the committed corpus stays as it
is:

```bash
mkdir -p /tmp/fuzz-json
./build-fuzz/packages/east-c-fuzz/fuzz_json -max_total_time=300 -timeout=25 -rss_limit_mb=2048 \
  /tmp/fuzz-json packages/east-c-fuzz/corpus/json
```

A sanitizer report, a crash, a leak or a hang stops either with a non-zero
exit; exploring writes the input that caused it (`crash-*`, `leak-*`,
`timeout-*`, `oom-*`) to the working directory, or to `-artifact_prefix=`. Run
one input again by naming it: `./build-fuzz/packages/east-c-fuzz/fuzz_json crash-...`.

## In CI

`.github/workflows/test-east-c.yml` runs the targets in two jobs:

- **Fuzz east-c (replay the corpus)**, on every push and pull request:
  builds the targets and replays each one's corpus (`-runs=0` over
  `corpus/<target>/`), so its answer depends on the change alone. Any report
  fails the job, which names each input that fails, run on its own.
- **Fuzz east-c (explore)**, nightly on main and when the workflow is run by
  hand (`workflow_dispatch`), never on a push or a pull request: each target
  explores for 300 seconds (`-max_total_time`), any report fails the job, and
  what it found — the inputs that failed and the inputs that reached new code
  — is uploaded as the `fuzz-east-c-explored` artifact. An input worth
  keeping goes into `corpus/<target>/` under a name saying what it holds, and
  from then on every pull request replays it.

`fuzz_beast2_auto` explores in fork mode with out-of-memory reports ignored
(`-fork=1 -ignore_ooms=1 -ignore_timeouts=0`, `-rss_limit_mb=2048` kept).
beast2 lets a container of zero-width elements — an `Array<Null>`, an array
of empty structs — hold up to 2^28 of them: the format's own bound, the same
in every runtime (`ZERO_WIDTH_MAX` in
`libs/east/src/serialization/beast2/v5/canonical.ts`). An input within that
bound can ask for gigabytes (C's 2 GiB pointer array), past the RSS limit, so
a run that stopped on it would find nothing else within seconds. Forked, it
goes on to find crashes, sanitizer reports, leaks and timeouts, each of which
still fails the job, and the `oom-*` inputs it writes are uploaded with the
rest. Whether the bound comes down is the format owner's decision. The replay
job is unaffected: no such input is in the corpus. The other targets explore
as above.

## Seed corpus

`corpus/<target>/` holds, for each target:

- a small value of every kind of East value — Null, Boolean, Integer, Float,
  String, DateTime, Blob, Array, Set, Dict, Struct, a Variant of three cases,
  an Option, a Ref, Vectors, Matrices of several rows, a recursive tree, a
  Ref that holds itself, nested Dicts and Sets, and a container held twice, so
  JSON writes a `{"$ref"}` and East text a back-reference (`1#.a`);
- for `fuzz_csv`, rows of every field type CSV carries;
- for the beast2 targets, those values as the CLI writes them (beast2, and
  beast v1 for `fuzz_beast_v1`), as a beast2 v4 container and as v5 with its
  frames uncompressed, and for `fuzz_beast2_ir` the CLI's test programs as it
  writes IR;
- no beast v1 seed for a value whose type holds a Vector, Matrix, Ref or
  Recursive type, which beast v1 has not (TypeScript's codec refuses each;
  `NO_BEAST_V1` in `make_seeds.sh` lists them) — the `refused_*` seeds are
  such values as an earlier encoder wrote them, Null in their type's place,
  which the decoder refuses;
- inputs that once made a decoder fail, under names saying what they hold.

The generated seeds are written by `make_seeds.sh` from a fuzz build: the
`fuzz_seed_values` tool builds each value with the runtime's constructors and
writes it through the runtime's codecs, checking the type line and the East
text read back, and the CLI reads each value's beast2 and writes it again as
beast2 and beast v1:

```bash
ASAN_OPTIONS=detect_leaks=0 packages/east-c-fuzz/make_seeds.sh build-fuzz/packages/east-c-cli/east-c \
  build-fuzz/packages/east-c-fuzz/fuzz_seed_values
```
