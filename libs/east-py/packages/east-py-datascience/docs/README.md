# East-Py Data Science Package Design

## Overview

`east-py-datascience` provides platform functions for data science, optimization, Bayesian inference, causal inference, and neural networks in the East programming language. Ten of the eleven module families (94 of 96 platform functions: `GoogleOr`, `XGBoost`, `LightGBM`, `GP`, `Scipy`, `Sklearn`, `PyMC`, `MADS`, `Optuna`, and `NeuralNet`) also run natively on the C++ runtime (`east-c-datascience`) with identical function names, types, and portable binary model blobs.

## Design Principles

1. **East Type System Compliance**: All inputs and outputs use East types (`EastArray`, `EastVector`, `EastMatrix`, `EastStruct`, `EastVariant`, `EastBlob`).
2. **Portable Cross-Runner Serialization**: Fitted models serialize into portable binary blobs (XGBoost UBJSON, SafeTensors/TorchScript for `NeuralNet`, and versioned little-endian `E3*` binary codecs for LightGBM, GP, SciPy, Sklearn, and PyMC) so models trained on either `east-py-datascience` or `east-c-datascience` load and predict identically on the other.
3. **Per-Model-Type Variants**: `ModelBlobType` uses specific variant cases per model type for static type safety and pattern matching.
4. **Configuration via Structs**: Optional parameters use `StructType` fields wrapped in `OptionType`.
5. **Sync Operations**: ML and optimization calls are CPU-bound synchronous platform functions.

## Architecture

### Model Serialization Strategy

| Module | Blob Format | Cross-Runner (`east-py` ↔ `east-c`) |
|---|---|---|
| `XGBoost` | Native UBJSON | Full train + predict + resave |
| `LightGBM` | `E3LGB001` portable binary (native booster text + classes) | Full train + predict + resave |
| `GP` | `E3GPR001` portable binary (kernel params + Cholesky `L` + `alpha`) | Full train + predict / predict_std |
| `Scipy` | `E3INT001` (interp1d) / `E3KDE001` (Gaussian KDE) | Full fit + evaluate |
| `Sklearn` | `E3SCL001` / `E3LBL001` / `E3ORD001` / `E3GMM001` / `E3CHN001` | Full fit + transform / predict |
| `PyMC` | `E3PMC001` portable binary (posterior draw arrays + metadata) | Full train + predict / summary / diagnostics |
| `NeuralNet` | `NetType` East data + SafeTensors / state blobs | Full train + forward / infer (torch & libtorch) |

### Modules

- **`MADS`**: Derivative-free black-box optimization via NOMAD 4 (`mads_optimize`) — Python (`PyNomadBBO`) and C++ (`libnomad`).
- **`Optuna`**: Bayesian hyperparameter tuning via TPE (`optuna_optimize`) — Python (`optuna`) and C++ (native TPE).
- **`GoogleOr`**: OR-Tools CP-SAT, Routing (TSP/CVRP/VRPTW/VRPPD), Linear LP/MIP (including columnar CSR and MathOpt duals/reduced costs), and Graph flows/assignment.
- **`Scipy`**: Descriptive/robust stats, correlations, histograms, KDE, 1-D interpolation, curve fitting, local/quadratic minimization, and dual annealing.
- **`XGBoost`**: Regressor, classifier, and quantile regression with UBJSON blobs.
- **`LightGBM`**: Regressor and classifier with portable `E3LGB001` blobs.
- **`GP`**: Gaussian Process regression with analytical LML gradients and uncertainty estimation.
- **`Sklearn`**: Scalers, encoders, GMM clustering, `RegressorChain`, splits, and regression/classification/ROC-AUC metrics.
- **`PyMC`**: Bayesian linear, hierarchical, and multi-layer models with NUTS/HMC sampling, posterior predictive checks, summaries, and convergence diagnostics.
- **`NeuralNet`**: Declarative neural network IR (`NetType`) with training (`nn_train`, `nn_init`, `nn_step`) and inference (`nn_forward`) on PyTorch and libtorch.
- **`Causal`** *(Python-only)*: Causal inference with DoWhy, EconML DML, ALE, and declarative `causal_experiment`.

## Package Structure

```
packages/east-py-datascience/
├── pyproject.toml
├── src/                            # TypeScript: platform declarations + types (one dir per module)
├── test/                           # TypeScript: export-only compliance specs (*.spec.ts) & examples
├── tests/                          # Python: pytest suites & cross-runner interchange tests
└── src/east_py_datascience/        # Python package
    ├── __init__.py                 # Main exports, `platform`
    ├── types.py                    # Shared type definitions & canonical ModelBlobType
    ├── _common.py                  # extra_guard, option_tag, expect_case, quiet_warnings
    ├── _categorical.py             # Categorical column handling shared by tree models
    ├── sklearn/                    # One package per module: <lib>/... + portable _blob.py codecs
    ├── xgboost/
    ├── lightgbm/
    ├── gp/
    ├── scipy/
    ├── pymc/
    ├── google_or/
    ├── mads/
    ├── optuna/
    ├── causal/
    └── nn/                         # Neural networks as data: types.py, _plan.py, _torch.py, nn_impl.py
```

## Dependencies

The only core runtime dependency is `numpy` (plus `elaraai-east-py`). Every backend library is an optional extra — `east-py-datascience[xgboost]`, `[lightgbm]`, `[torch]`, `[google-or]`, `[scipy]`, `[sklearn]`, `[gp]`, `[pymc]`, `[mads]`, `[optuna]`, `[causal]`, or `[all]` — declared in `pyproject.toml`. Each module guards its extra with `extra_guard` and imports the library lazily inside the platform function (see `docs/conventions/PYTHON_OPTIONAL_DEPS.md`).

## Module Documentation

Per-module documentation lives in each implementation's docstrings (every platform function documents its East fields, return shape, and errors) and in `SKILL.md`, which backs the `east:east-py-datascience` plugin skill.
