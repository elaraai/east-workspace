# east-c-datascience

east-py-datascience's platform functions on the C runtime (Google OR-Tools,
XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS, Optuna, and the neural
networks stated as data — 10 families / 94 platform functions), one family at a
time and whole, under east-py-datascience's own compliance suites. C++17 over
east-c's C API; built with `-DEAST_C_DATASCIENCE=ON` as shared libraries the
CLI opens at run time (`libeast-c-datascience`, `libnomad` for LGPL-3.0 NOMAD,
and `libeast-c-nn` for the libtorch half), published beside the runner as
`@elaraai/east-c-datascience` (+ `-linux-x64`).

## Commands

```bash
make fetch-ortools fetch-libtorch             # once: the pinned OR-Tools and libtorch releases
make build EAST_C_DATASCIENCE=ON              # from libs/east-c
make test-east-c-datascience                  # all 11 suites (GoogleOr, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS, Optuna, NeuralNet)
make stage-datascience                        # what the npm package ships (build/stage-datascience/lib)
make check-datascience-floor                  # … every file held to the glibc floor (a build on it: AlmaLinux 9)
```

## Rules

- **The library links none of east-c.** Its `east_*` calls bind to the runtime
  the binary exports when it is opened (`east-c-cli/src/package_loader.c`), so
  one runtime lives in the process; everything but the C surface in `include/`
  is hidden. A new entry point goes in that header with `EAST_DS_API`, and
  the loader resolves it by name. Anything torch goes in `libeast-c-nn`
  (`src/nn/`), behind the stubs of `nn_stub.cc`, so OR-Tools and XGBoost work
  without libtorch installed.
- **Every shipped library holds the floor.** The release builds on AlmaLinux 9
  (glibc 2.34, GCC 11); a prebuilt library comes from an archive built there
  (`scripts/fetch-ortools.sh`), and `scripts/check-glibc-floor.mjs` over the
  staged `lib/` is the gate. libtorch is pinned in `scripts/libtorch-pins.json`
  and fetched at install, never published.

- **A family moves whole.** Every function of east-py-datascience's family,
  with its names, types and semantics — `google_or_linear_solve` picks the
  backend by the same ids, `xgboost_train_classifier` hands the library the
  parameters the sklearn wrapper hands it. A new family lands with its suite
  in `DATASCIENCE_SUITES` (`../../Makefile`) and nothing of it left behind.
- **The python runner is the reference.** Mirror its order of checks and its
  messages where a spec pins them (`expect_case`, the shape and categorical
  errors), and its quirks where a result depends on them (hints collapsed to
  the last value, a quantile trained twice kept once).
- **Results are built in the declared type.** A body gets the call's
  `output_type`; `StructBuilder`, `variant`, `some`/`none`, `dict` and `array`
  in `src/value_util.h` take their types from it. Never hand-build an East
  type here.
- **A blob both runners read.** Every family's model blob uses a portable
  cross-runner binary format (XGBoost's UBJSON / `E3XGBQ01`; `E3LGB001` for
  LightGBM; `E3GPR001` for GP; `E3INT001`/`E3KDE001` for Scipy;
  `E3SCL001`/`E3ENC001`/`E3GMM001`/`E3CHN001` for Sklearn; `E3PMC001` for
  PyMC) via `src/blob_codec.h` ↔ `east_py_datascience/_blob_codec.py`. Change
  both sides together and regenerate `test/fixtures/xgboost_interchange.json`
  or `test/fixtures/portable_interchange.json`.
- **The neural-network specification is the contract.** `src/nn/` implements
  `libs/east-py/packages/east-py-datascience/docs/neural-networks.md` — its
  shapes, conventions and the wording of its refusals — on libtorch, the
  kernels the python interpreter runs on, never a hand-written kernel. A new
  operation or a changed convention is a change to that document first, then
  to both interpreters (`_torch.py` there, `torch_interp.cc` here), then to
  `test/nn.spec.ts`, which both runners must pass; a change to the numerics
  means regenerating `test/nn.reference.generated.ts` there. libtorch is
  pinned at the torch version of `libs/east-py/uv.lock`
  (`scripts/fetch-libtorch.sh`); move both together.
- **Nothing downloads at build time.** XGBoost, LightGBM, LBFGSpp and NOMAD 4
  archives are checked in under `third_party/` with SHA-256 hashes (NOMAD is
  built as its own shared library `libnomad.so` for LGPL-3.0 compliance);
  OR-Tools (which also provides Eigen 3.4 and Boost.Math headers) comes from an
  install the fetch script pins. Match `libs/east-py/uv.lock`'s versions
  (`scripts/check-version-drift.mjs`), so both runners run the same native
  versions and share compatible model blobs.

## See also

- [`README.md`](README.md) — build, tests, layout.
- [`../../CLAUDE.md`](../../CLAUDE.md) — lib-level overview and `make` targets.
- [`../east-c-std/CLAUDE.md`](../east-c-std/CLAUDE.md) — the C platform
  package this one follows.
