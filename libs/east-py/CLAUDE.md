# east-py

Python runtime for the East language, plus data-science and I/O platform
functions. uv workspace; self-contained under `libs/east-py/`.

## Packages

| Package | Purpose |
|---|---|
| `packages/east-py` | Core Python runtime — the East type system, the `East.function` expression builders, the east-c bridge (compile, builtins, serialization). See `packages/east-py/CLAUDE.md` for architecture. |
| `packages/east-py-std` | Standard platform functions (console, fs, path, crypto, time, random). |
| `packages/east-py-io` | I/O platform functions — SQL/NoSQL databases, S3, file formats, compression. |
| `packages/east-py-datascience` | ML and optimization platform functions (Google OR-Tools, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, NeuralNet, MADS, Optuna, Causal). |
| `packages/east-py-llm` | Language models on PyTorch: `@elaraai/east-llm`'s functions, inference and fine-tuning. Its suites are `libs/east-llm`'s; `make test-east-py-llm` exports and replays them. |
| `packages/east-py-cli` | Command-line entry point. |

## Commands

```bash
make install       # uv sync (run once after pulling)
make test          # All Python tests
make lint          # license headers, ruff, the East rules, mypy; then east-py-datascience's TypeScript
make lint-ruff     # ruff over every python file in the checkout, this lib's and the rest
make lint-east     # the East rules: east-py lint packages scripts (a test tree is held to the value rules)
make typecheck     # mypy over each package's source; part of lint
make check         # lint + test
```

What each East rule holds, and what the build and the runtime hold instead:
`../../docs/conventions/EAST_PY_INTEROP.md` §8. A finding is fixed, never
exempted.

See `../../docs/conventions/MAKEFILE_TARGETS.md` for the full target list.

## Workspace

uv workspace, single `uv.lock` at this lib's root. Cross-package deps use
`{ workspace = true }` in each `pyproject.toml`.

## See also

- `../../docs/conventions/PYTHON_OPTIONAL_DEPS.md` — declaring optional
  native deps and the `find_spec` + lazy-import guard pattern.
- `packages/east-py-datascience/SKILL.md` — matches the
  `east:east-py-datascience` plugin skill — **DO NOT EDIT casually**.
- `packages/east-py-std/SKILL.md` / `packages/east-py-io/SKILL.md` — match
  the `east:east-py-std` / `east:east-py-io` plugin skills (Python-only,
  like `east:east-py`) — **DO NOT EDIT casually**.
- `packages/east-py/CLAUDE.md` — core runtime architecture
  (homoiconic type system, layer map, Cython acceleration).
