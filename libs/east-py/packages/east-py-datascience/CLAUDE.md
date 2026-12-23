# East Data Science

Data-science and ML platform functions for the East language. Hybrid
TypeScript + Python package:

- `src/` — TypeScript source (platform function type definitions).
- `src/east_py_datascience/` — Python source (platform function
  implementations).
- `test/` — TypeScript export-only specs (`*.spec.ts`); their IR is what
  the Python side runs. A test named `… (x86-64)` pins an answer only x86-64
  gives (XGBoost's fit, whose floating point is the library's own); the
  east-c, east-py and east-node harnesses skip it on another architecture.
- `tests/` — `test_compliance.py`, a pytest wrapper that replays that IR
  (one subprocess per IR file, through east-py's core runner), and the
  model-blob specs `test_saved_globals.py`, `test_model_blob_loader.py`,
  `test_torch_state_dict.py` (a torch state dict is read weights-only, a
  pickle naming a global refused unrun) and `test_portable_blob_readers.py`
  (a pickle, a cut, or counts that contradict the bytes are refused by every
  portable reader), which `make test-east-py-datascience` and CI run after
  the replay; `blob_payloads.py` holds the pickles they hand the readers.

## Commands

```bash
make build       # tsc
make test        # export the spec IR, then replay it with pytest
make test-export # export IR to EAST_DATASCIENCE_IR_DIR (for the Python side)
make test-py     # replay already-exported IR from EAST_DATASCIENCE_IR_DIR
make lint        # eslint + ruff
make typecheck   # mypy
```

`EAST_DATASCIENCE_IR_DIR` is the checkout's `tmp/east-py-datascience`, set by
the root `paths.mk` — run these through make; a bare `pytest` skips the replay.

The canonical full run is `make test-east-py-datascience EAST_QUIET=1` from
`libs/east-py` (export + replay through the core runner). The Python package
is pure Python, so `.py` edits are live through the editable install.

See [`../../../../docs/conventions/MAKEFILE_TARGETS.md`](../../../../docs/conventions/MAKEFILE_TARGETS.md).

## Modules

### Shared helpers

- `_common.py` — `serialize` / `deserialize` (cloudpickle blobs: the
  `causal` DML estimator, and the XGBoost / LightGBM pickles of releases up to
  1.0.128 that `xgboost_resave` / `lightgbm_resave` convert; `deserialize` is
  the package's only reader of a pickle, read in those three places),
  `extra_guard` (every module builds its `_check_<lib>_support()` from it),
  `option_tag` / `expect_case` (option and model-blob readers), and
  `quiet_warnings` (scoped `UserWarning` / `FutureWarning` filter for chatty
  fits). Reuse these; do not re-implement them per module.
- `_saved_globals.py` — `SAVED_GLOBALS`, the exact `(module, name)` pairs
  `deserialize` rebuilds a blob from; any other is refused, in the one
  wording every reader uses (`_blob_codec.LEGACY_RETRAIN_MESSAGE`, the
  reason after it). `tests/test_saved_globals.py` builds every blob the
  package reads — each `causal_dml_train` configuration, and the earlier
  releases' XGBoost and LightGBM pickles as those releases wrote them — and
  walks it: a pair a blob names that is not listed fails it with the lines to
  add, and a listed pair no blob names fails it with the lines to remove.
  Save named, importable objects only — never a lambda or closure
  (cloudpickle would store its code, which the loader refuses). The lock pins
  other library versions on Python 3.13+ and on Intel macOS than CI's Python
  3.12 runs: a pair only some pinned versions save goes in
  `SAVED_BY_SOME_VERSIONS` with those versions (none does now), and a lock
  change that moves one of those sets means running the two specs under it
  as well.
- `_blob_codec.py` — portable binary model codec mirroring
  `east-c-datascience/src/blob_codec.h` (used by LightGBM, GP, Scipy, Sklearn,
  and PyMC so models trained on either runner predict on the other). It
  holds every count and shape a blob gives to the bytes it holds
  (`BlobReader.f64_array`) and refuses a blob that contradicts itself as
  corrupted (`BlobReader.corrupt`), naming the function.
- `_categorical.py` — categorical column handling shared by xgboost and
  lightgbm (`categorical_config`, `prepare_categorical`, `apply_categorical`).

### Optimization

- **MADS** (`mads/`) — derivative-free blackbox optimization (NOMAD 4: PyNomadBBO on Python, `libnomad.so` on `east-c`).
- **Optuna** (`optuna/`) — Bayesian optimization with TPE sampler (Optuna on Python, Parzen-window TPE on `east-c`).
- **Scipy** (`scipy/`) — scientific optimization, curve fitting, interpolation, statistics, KDE (also on `east-c`).
- **GoogleOr** (`google_or/`) — Google OR-Tools — CP-SAT, vehicle routing, LP/MIP (incl. duals), min-cost flow, max flow, assignment (also on `east-c`).

### Machine learning

- **XGBoost** (`xgboost/`) — gradient boosting (regression, classification, quantile; UBJSON blobs; also on `east-c`).
- **LightGBM** (`lightgbm/`) — fast gradient boosting with leaf-wise growth (portable `E3LGB001` blobs; also on `east-c`).
- **NeuralNet** (`nn/`) — a network as East data (#1357): `types.py` the East types (twins of `src/nn/nn.ts`), `_plan.py` the resolution, element-type inference and refusals of `docs/neural-networks.md` (the specification both runners follow), `_torch.py` the torch interpreter (f32 and f64 element kinds, differentiable; `segments` and `key_sets` attention in memory proportional to the allowed pairs — groups bucketed by length through the fused kernel, listed pairs scored in chunks — the dense path for `none`, `causal` and a bias), `nn_impl.py` the platform functions `nn_init`/`nn_train`/`nn_run` with the plan and weight caches. `tests/nn_families.py` holds the reference families as `NetType` values and as hand-written torch (the ragged transformer, the conditioned U-Net, and three small ones for the selection, grid and rotary operations), `tests/test_nn_reference.py` proves the interpreter against them, and `tests/fixtures/make_nn_reference.py` writes `test/nn.reference.generated.ts` — the families, their weights and torch's outputs as East literals, which `test/nn.spec.ts` holds both runners to. `bench/attention.mjs` measures a masked attention's memory on both runners at the requirements' size (R17); `bench/model.mjs` (with `bench/model_forward.py`) a long-lived model's preparation and per-call cost beyond the forward pass (R24). `tests/fixtures/make_nn_torch_reference.py` writes `test/nn.torch.reference.generated.ts`, a torch-trained state dict both runners import (R28). `tests/fixtures/make_nn_train_reference.py` writes `test/nn.train.reference.generated.ts` — one AdamW step with a weight decay per parameter group from torch's own optimiser, and the weights after an epoch in the seeded shuffle's order — which `test/nn.train.spec.ts` holds both runners to; regenerate it when the trainer's arithmetic changes. Regenerate it when a family, the interpreter's numerics or the init change (`uv run --package elaraai-east-py-datascience python tests/fixtures/make_nn_reference.py`). A change to an operation's semantics is a change to the specification first, then to both interpreters (`east-c-datascience/src/nn/torch_interp.cc`, on libtorch).
- **GP** (`gp/`) — Gaussian Process regression (portable `E3GPR001` blobs; also on `east-c`).

### Bayesian inference

- **PyMC** (`pymc/`) — Bayesian linear regression, hierarchical models, multi-layer joint estimation (portable `E3PMC001` blobs; native C++17 NUTS/HMC on `east-c`).

### Causal inference

- **Causal** (`causal/`) — DoWhy backdoor effects + refuters, EconML LinearDML CATE, PyALE dose-response (Python-only).

### ML utilities

- **Sklearn** (`sklearn/`) — preprocessing, metrics, data splitting, GMM clustering, regressor chains (portable blobs; also on `east-c`).

## Optional dependencies

Every module that wraps a third-party native library follows the
two-layer `find_spec` + lazy-import guard pattern in
[`../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md`](../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md).
Read that before adding a new module.

## Documentation maintenance

When changes affect the public API, keep these in sync:

### Adding a platform function

1. `SKILL.md` — add to the module's decision-tree branch.
2. `*.examples.ts` — add a working example (the search index is
   regenerated from these).

### Adding a new module

All of the above, plus:

1. `README.md` — add row to the appropriate Modules + Optional
   Dependencies tables.
2. `SKILL.md` — add row to the Available Modules table and a new
   decision-tree branch.
3. `CLAUDE.md` (this file) — add entry under the appropriate Modules
   subsection.

## See also

- [`SKILL.md`](SKILL.md) — authoring cheat-sheet. **Matches the
  `east:east-py-datascience` plugin skill — DO NOT EDIT casually.**
- [`STANDARDS.md`](STANDARDS.md) — TypeDoc + testing standards.
- [`../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md`](../../../../docs/conventions/PYTHON_OPTIONAL_DEPS.md)
  — declaring optional native deps and the import-guard pattern.
- [`../../../../docs/conventions/EAST_TS_INTEROP.md`](../../../../docs/conventions/EAST_TS_INTEROP.md)
  — TS↔East rules for the TS side of this hybrid package.
- [`../east-py/CLAUDE.md`](../east-py/CLAUDE.md) — core Python runtime
  architecture.
