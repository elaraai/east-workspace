# east-c-llm

`@elaraai/east-llm`'s inference functions on the C runtime, on llama.cpp:
C++17 over east-c's C API, built with `-DEAST_C_LLM=ON` as one shared library
the CLI opens at run time, and published beside the runner as
`@elaraai/east-c-llm` (+ `-linux-x64`). [`README.md`](README.md) has the
commands and the layout.

## Rules

- **The library links none of east-c.** Its `east_*` calls bind to the runtime
  the binary exports when it is opened (`east-c-cli/src/package_loader.c`), so
  one runtime lives in the process; everything but the C surface in `include/`
  is hidden.
- **The two runtimes are one contract.** `east-py-llm` has the same functions,
  chat formats and messages: `llm_common.h` mirrors `_gguf.py` and
  `_tokenizer.py`. A change to one is a change to both, with a case in
  `libs/east-llm/packages/east-llm/test/inference.spec.ts`, which both replay.
- **What it shares with east-c-datascience is there**: `value_util.h` and
  `blob_codec.h`, headers only.
- **Nothing downloads at build time.** llama.cpp is pinned in
  `scripts/llama-pins.json` and built by `scripts/fetch-llama.sh`.
- **Every shipped library holds the floor** (AlmaLinux 9: glibc 2.34, GCC 11),
  `make check-llm-floor`.

## See also

- [`../../CLAUDE.md`](../../CLAUDE.md) — lib-level overview and `make` targets.
