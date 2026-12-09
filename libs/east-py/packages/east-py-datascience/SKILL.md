---
name: east-py-datascience
description: "Data science and machine learning platform functions for the East language (TypeScript types plus directly callable Python implementations). Use when an East program needs (1) optimization: MADS (derivative-free), Optuna (Bayesian), SimAnneal / ALNS (combinatorial), Scipy, Google OR-Tools (constraint programming, vehicle routing, LP/MIP, graphs); (2) machine learning: XGBoost, LightGBM, NGBoost, Gaussian processes, and neural networks as data with NeuralNet (trained by torch, run by torch or east-c); (3) Bayesian and hierarchical models with PyMC; (4) causal inference with DoWhy, EconML DML and ALE, or one declarative experiment with Causal.experiment (naive vs adjusted effect, overlap, robustness, an honesty verdict); (5) Sklearn preprocessing, metrics and splits, MAPIE conformal intervals, SHAP explanations; (6) calling the east_py_datascience functions from python or an East.function body."
---

# East Data Science

Data science and machine learning platform functions for East: optimisation,
ML models, Bayesian and causal inference, preprocessing and
explainability. This is the platform's **Reason** layer — a model earns its
place by improving a decision (a forecast or optimisation that feeds a
`decision`), so wire its outputs toward one. The functions run on the python
runtime, and the Google OR-Tools, XGBoost and NeuralNet families on the C
runtime too (`east-c-datascience`, the same names, types and results; the
networks on libtorch, training included): an e3 task needs a python runner, or
an east-c runner for those (see Related skills).

## Before writing code — search the example index

Every East API has a tested example in the plugin's index — the index IS the
API reference, printed from each example's IR in TypeScript or python. Before
writing or changing East code:

1. Call `mcp__plugin_east_east__search_east_examples` for each capability you
   are about to use — `language: "python"` for east-py, `"typescript"`
   otherwise. Summaries come back first: id, signature, the inputs and the
   expected result, a few hundred bytes each.
2. Fetch the one or two that match with `mcp__plugin_east_east__get_east_example`
   and pattern your code on them.
3. Do not read `node_modules/@elaraai/**` or `*.examples.ts` files wholesale,
   and do not reason from `.d.ts` signatures: the index holds the same
   programs, exact and far cheaper, and the signatures omit the runtime rules
   that make East code correct.

Nothing is injected for you; the search is the step.

## Quick Start

```typescript
import { East, FloatType, VectorType, none, some } from "@elaraai/east";
import { MADS } from "@elaraai/east-py-datascience";

// Tune feed rate and temperature to minimise a defect rate
export const tune = East.function([], MADS.Types.ResultType, $ => {
    const objective = $.const(East.function([VectorType(FloatType)], FloatType, ($, x) => {
        const feed = $.let(x.get(0n).subtract(5.0));
        const temp = $.let(x.get(1n).subtract(180.0));
        $.return(feed.multiply(feed).add(temp.multiply(temp).multiply(0.01)));
    }));
    const x0 = $.let(East.Vector.fromArray([8.0, 200.0]));
    const bounds = $.let({ lower: East.Vector.fromArray([1.0, 100.0]), upper: East.Vector.fromArray([10.0, 250.0]) });
    const config = $.let({
        max_bb_eval: some(100n), display_degree: some(0n), direction_type: none,
        initial_mesh_size: none, min_mesh_size: none, seed: some(42n),
    });
    $.return(MADS.optimize(objective, x0, bounds, none, config));   // none: no constraints
});
```

## Decision Tree: Which Module to Use

```
Task → What do you need?
    │
    ├─ MADS (derivative-free continuous optimisation) → .optimize(objective, x0, bounds, constraints: Option, config)
    ├─ Optuna (Bayesian hyperparameter tuning) → .optimize()
    ├─ SimAnneal (discrete / combinatorial) → .optimize(), .optimizePermutation(), .optimizeSubset()
    ├─ ALNS (adaptive large neighbourhood search) → .optimize([SolutionType], initial, objective, destroys, repairs, config)
    │   — generic over the solution type S: define your own struct
    ├─ GoogleOr (OR-Tools; on the python and the C runtimes)
    │   ├─ CP-SAT → .cpsatSolve(), .cpsatSolveAll() · in columns .cpsatSolveColumns() (domains and linear rows as
    │   │   vectors, the other constraint kinds over named variables; values by index)
    │   ├─ Routing → .routingSolve() (TSP, CVRP, VRPTW, VRPPD)
    │   ├─ Linear → .linearSolve() (LP, MIP) · in columns .linearSolveColumns() (bounds, rows by row_ptr/col_ix/coeff
    │   │   and the objective as vectors — nothing crosses an element at a time; values by index) · with exact LP duals
    │   │   (`row_duals` + `reduced_costs`), MIP warm-start hints, and MathOpt fallback .linearSolveWithDuals() /
    │   │   .linearSolveColumnsWithDuals() (on both python and C runtimes)
    │   └─ Graph → .minCostFlow(), .maxFlow(), .assignment() (dense cost matrix),
    │              .minCostAssignment() (sparse arcs, task capacity, opt-out penalty)
    ├─ Scipy
    │   ├─ Optimisation → .optimizeMinimize(), .optimizeMinimizeQuadratic(), .optimizeDualAnnealing()
    │   ├─ Statistics → .statsDescribe(), .statsPearsonr(), .statsSpearmanr(), .statsPercentile(), .statsPercentileOfScore(),
    │   │               .statsIqr(), .statsMedian(), .statsMad(), .statsRobust()
    │   ├─ Histogram / KDE → .histogram(), .kdeFit(), .kdeEvaluate()
    │   ├─ Curve fitting → .curveFit()
    │   └─ Interpolation → .interpolate1dFit(), .interpolate1dPredict()
    ├─ XGBoost (on the python and the C runtimes) → train .trainRegressor(), .trainClassifier(), .trainQuantile() ·
    │            predict .predict(), .predictClass(), .predictProba(), .predictQuantile(), .resave() — a model blob is XGBoost's
    │            own UBJSON model, so one trained on either runtime predicts on the other
    ├─ LightGBM → train .trainRegressor(), .trainClassifier() · predict .predict(), .predictClass(), .predictProba()
    ├─ NGBoost (probabilistic boosting) → .trainRegressor() · .predict(), .predictDist()
    ├─ NeuralNet — a network as East data (NetType: inputs, params with decay + lr_scale, modules, nodes, outputs;
    │   the operations of docs/neural-networks.md: gather/take_along/mask_select/mask_indices/repeat/range/searchsorted/
    │   shape_of/scatter_add/scatter_update, embedding_bag/segment ops [float/float64], linear/einsum/conv1d/conv2d/
    │   avg_pool1d/max_pool1d/max_pool2d/upsample_nearest/upsample_linear/layer_norm/rms_norm/group_norm, element-wise
    │   [float, float64, integer, boolean; floor_div/maximum/minimum/lgamma/expm1/erf/is_finite], axis reductions +
    │   argsort/argmin, attention with GQA/MQA, none/causal/segments/key_sets masks, sparse [pairs, heads]/[pairs, 1]
    │   bias with -inf masking, and dropout none/fused/deterministic, rotary, dropout, random_* [float/float64], call
    │   [per-call training & precision overrides], loop)
    │   → .build(g => …) / .trainConfig(…) / .runConfig(…) / .paramSpec(…) host builders (and Python NetBuilder /
    │     train_config / run_config with TensorRef operators — zero wire/runtime impact)
    │   → .init(net, seed) weights (including trunc_normal / orthogonal) · .train(net, weights, batches, validation,
    │     config) (per-param decay & lr_scale, loss_weight skip, select best/last, extra validation metrics dict,
    │     grad_accum_steps, warmup_cosine/warmup_linear/reduce_on_plateau, EMA, bf16/f32, recompute) ·
    │     .run(net, weights, batch, outputs, config) (f32/bf16) · .importTorch(blob, names) / .exportTorch(weights, names),
    │     each on the python runtime or on east-c (libtorch), CPU or CUDA — prepared form cached by weights identity;
    │     every random draw is a function of the seed, the node and the row's key
    ├─ GP (Gaussian process regression) → .train() · .predict(), .predictStd()
    ├─ MAPIE (conformal prediction)
    │   ├─ Regression → .trainConformalRegressor(), .trainCQR() · classification → .trainConformalClassifier()
    │   ├─ Predict → .predictInterval(), .predictSet()
    │   └─ For SHAP → .uncertaintyPredictorRegressor(), .uncertaintyPredictorClassifier()
    ├─ Sklearn
    │   ├─ Splitting → .split() (N-way, stratify, overlap, multi_overlap) · overlap filtering → .overlap()
    │   ├─ Scaling → .standardScalerFit/Transform(), .minMaxScalerFit/Transform(), .robustScalerFit/Transform()
    │   ├─ Encoding → .labelEncoderFit/Transform/InverseTransform(), .ordinalEncoderFit/Transform()
    │   ├─ Class weights → .computeClassWeight()
    │   ├─ Metrics → .computeMetrics(), .computeMetricsMulti() · .computeClassificationMetrics(),
    │   │   .computeClassificationMetricsMulti() · .rocAucScore(), .logLoss(), .confusionMatrix()
    │   ├─ Multi-target → .regressorChainTrain(), .regressorChainPredict()
    │   └─ GMM clustering → .gmmFit(), .gmmPredict(), .gmmPredictProba(), .gmmScoreSamples(), .gmmSample(), .gmmBic(),
    │       .gmmAic() · .silhouetteScore()
    ├─ PyMC (Bayesian inference)
    │   ├─ Train → .trainRegression(), .trainHierarchical(), .trainMultiLayer() · predict → .predict(), .predictDistribution()
    │   └─ Posterior → .posteriorSummary(), .posteriorSamples() · diagnostics → .diagnostics(), .posteriorPredictiveCheck()
    ├─ Causal (one declarative experiment and an honesty verdict) — generic over the row struct: data is an
    │   Array<Struct> (fields = columns), the row type a type argument, config naming columns by field
    │   ├─ Did X change Y, and can I trust it? → .experiment([Row], data, config)
    │   │   (binary treatment; naive vs adjusted effect, confounder balance, propensity overlap, a placebo / E-value
    │   │   robustness check, and a verdict: causal / modest / adjustment_insufficient / non_identifiable_positivity /
    │   │   not_estimable; `adjusted` is none when the engine refuses. DoWhy / EconML / PyALE are internal.)
    │   └─ What real trial would confirm it? → .designValidation([Row], data, config, result, designConfig)
    │       (a randomised-trial recipe: sample size, split options, match-on categories, power curve, rationale)
    │   Honesty caveats: `causal` means robust to the observed backdoor set and the refuters that ran — not correctly
    │   signed, free of reverse causation or of unobserved confounding. overlap.support_strength (refused / thin /
    │   strong vs config.strong_overlap, default 0.55) tempers thin support to modest; opt-in config.evalue_floor folds
    │   a weak E-value (risk-ratio scale) into modest; opt-in config.expected_sign flags an implausibly signed effect
    │   (refutation.expected_sign_ok = some(false), verdict adjustment_insufficient). Clustered designs
    │   (bootstrap.cluster_column) cluster the placebo and the naive CI too.
    └─ Shap (explainability)
        ├─ Create → .treeExplainerCreate() (XGBoost only), .kernelExplainerCreate() (any model)
        ├─ Compute → .computeValues(), .featureImportance()
        └─ KernelExplainer takes XGBoost, LightGBM, NGBoost, GP, RegressorChain and MAPIE models
```

## Data and Types

Data is East tensors: features `MatrixType(FloatType)` (rows × features),
targets `VectorType(FloatType)`, class labels `VectorType(IntegerType)`; the
predictions come back as vectors. Build them with
`East.Matrix.fromArray([[…], […]])` and `East.Vector.fromArray([…])` in
TypeScript, `EastMatrix` / `EastVector` (numpy) in python. The package
re-exports East's constructors as `VectorType` / `SharedVectorType` and
`SharedMatrixType`.

Each module's own types are under `Module.Types.*` — and at the top level
under a prefixed name (`MADSConfigType`, `XGBoostModelBlobType`, …):

```typescript
import { MADS, Optuna, ALNS, Sklearn, XGBoost, ModelBlobType } from "@elaraai/east-py-datascience";

MADS.Types.BoundsType          // { lower, upper } vectors
MADS.Types.ConfigType          // every field an Option: some(v) / none
MADS.Types.ConstraintType      // variant eb / pb over a constraint function
MADS.Types.ResultType          // { x_best, f_best, success, … }
Optuna.Types.ParamSpaceType    // one parameter's search space
Optuna.Types.StudyResultType
ALNS.Types.ConfigType          // and ALNS.Types.ResultType, over the solution type
Sklearn.Types.SplitConfigType
XGBoost.Types.ModelBlobType    // a trained model
ModelBlobType                  // the union of every library's model blob, for an arbitrary trained model
                               // (AnyModelBlobType is the SHAP explainer's input union)
```

A model blob round-trips: what a train function returns is exactly what the
predict and explain functions take — store it in a dataset, pass it between
tasks, or hand it to `Shap`.

## Common patterns

Search the index for a module's worked examples (`XGBoost train predict`,
`MADS optimize`, …); each config is a struct whose every field is an Option,
spelled `some(value)` or `none`. An optimiser's objective is an East function
of the decision vector, `East.function([VectorType(FloatType)], FloatType, …)`,
bound with `$.const` and passed with the start point, the bounds and the
config; the result carries `x_best` and `f_best` (see the Quick Start).

## NeuralNet Builders (TypeScript & Python)

Both TypeScript and Python ship zero-overhead host builders that emit plain
`NetType`, `NnTrainConfigType`, and `NnRunConfigType` values (no wire or
runtime impact; runs identically on `east-py` and `east-c`):

```typescript
// TypeScript: NeuralNet.build / trainConfig / runConfig
import { NeuralNet } from "@elaraai/east-py-datascience";

const net = $.let(NeuralNet.build(g => {
    g.module("block", m => {
        const x = m.input("x", 2);
        const h = m.rmsNorm(x, 8, { name: "norm" });
        return { y: m.add(x, m.linear(m.silu(m.linear(h, 8, 8, { name: "up" })), 8, 8, { name: "down" })) };
    });
    const x = g.input("x", 2), target = g.input("target", 2);
    const h = g.call("block", "b0", { x }, { training: false, precision: "f32" }).name;
    const pred = g.linear(h, 8, 1, { name: "head", lrScale: 2.0 });
    const err = g.sub(pred, target);
    return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0), pred };
}), NeuralNet.Types.NetType);

const cfg = $.let(NeuralNet.trainConfig({
    loss: "loss", validation: "loss", lr: 1e-3, epochs: 20, gradAccumSteps: 2,
    schedule: { reduce_on_plateau: { factor: 0.5, patience: 3, minLr: 1e-5 } },
}), NeuralNet.Types.NnTrainConfigType);
const runCfg = $.let(NeuralNet.runConfig({ device: "auto", precision: "bf16" }), NeuralNet.Types.NnRunConfigType);
```

```python
# Python: NetBuilder + TensorRef operators + train_config / run_config
from east_py_datascience.nn import NetBuilder, nn_init, nn_run, nn_train, run_config, train_config

g = NetBuilder()
x, target = g.input("x", 2), g.input("target", 2)
pred = x.rms_norm(8, name="norm").linear(8, 16, name="fc1").silu().linear(16, 1, name="fc2", lr_scale=2.0)
loss = ((pred - target) ** 2).reshape(-1).mean(0)
net = g.build({"loss": loss, "pred": pred})

weights = nn_init(net, 7)
cfg = train_config(loss="loss", validation="loss", metrics={"mae": "loss"}, lr=1e-3, epochs=20, grad_accum_steps=2)
trained = nn_train(net, weights, train_batches, val_batches, cfg)
out = nn_run(net, trained["weights"], batch, out_names, run_config(device="auto", precision="bf16"))
```

## Calling from Python (the functions directly)

The platform functions are exported from `east_py_datascience` as **plain
callables over East values** — no IR, no compile — and, the same objects,
callable inside an `East.function` body, where the call is the `Platform`
node with the declared signature. A project's own `@East.platform_function`
imports and calls them (the preferred way to use xgboost / torch
/ sklearn from project python); a python East body calls them the same way and
compiles against the package's `platform` list:

```python
from east import East, FloatType, MatrixType, VectorType, coerce_to, none, some
from east_py_datascience import xgboost_predict, xgboost_train_regressor
from east_py_datascience.xgboost import XGBoostConfigType

@East.platform_function(inputs=[MatrixType(FloatType), VectorType(FloatType), MatrixType(FloatType)],
                        output=VectorType(FloatType))
def forecast(X_train, y_train, X_new):
    config = coerce_to({
        "n_estimators": some(200), "max_depth": some(4), "learning_rate": some(0.05),
        "min_child_weight": none, "subsample": none, "colsample_bytree": none,
        "reg_alpha": none, "reg_lambda": none, "gamma": none,
        "random_state": some(42), "n_jobs": none, "sample_weight": none,
        "categorical_features": none, "categorical_n": none,
        "max_cat_to_onehot": none, "max_cat_threshold": none,
        "scale_pos_weight": none,   # the binary class-imbalance weight (classifiers)
    }, XGBoostConfigType)
    model = xgboost_train_regressor(X_train, y_train, config)   # a model blob, East in and out
    return xgboost_predict(model, X_new)
```

Rules:

- **Inputs are East values, not numpy**: `EastMatrix` / `EastVector` for data,
  an `EastStruct` config built with `coerce_to(dict, ConfigType)` — every
  `Option` field spelled `some(value)` or `none` (a plain value or `None` is
  refused) — and `variant(case, value, Type)` for a variant.
- **Config and blob types live in each submodule**
  (`east_py_datascience.xgboost.XGBoostConfigType`, `…XGBoostModelBlobType`),
  mirroring the TypeScript `Module.Types.*`.
- **Names are the platform names** (`xgboost_train_regressor`,
  `mads_optimize`, …), except GoogleOr's, exported without the `google_or_`
  prefix: `cpsat_solve`, `cpsat_solve_all`, `cpsat_solve_columns`,
  `routing_solve`, `linear_solve`, `linear_solve_columns`,
  `linear_solve_with_duals`, `linear_solve_columns_with_duals`, `min_cost_flow`,
  `max_flow`, `assignment`, `min_cost_assignment`.
- **Inside an East body**: `East.function([...], ..., lambda b, X, y, cfg:
  xgboost_predict(xgboost_train_regressor(X, y, cfg), X))` — the calls are
  `Platform` nodes; `East.compile(fn, platform=east_py_datascience.platform)`
  runs it (the list the e3 python runner registers).
- **The generic ones take the type argument first in a body**, as TypeScript
  reads: `causal_experiment(RowType, rows, config)`,
  `alns_optimize(SolutionType, initial, objective, destroy, repair, config)`.
  From python they take the values alone (`causal_experiment(rows, config)`):
  they read the values, not the type.
- Optional dependencies gate at call time: a function raises
  `NotImplementedError` naming the missing extra (`east-py-datascience[causal]`).
- **Ask for torch through the extras**
  (`elaraai-east-py-datascience[torch,lightning]`), and list no `torch` of the
  project's own: the extras pin the torch the release was tested with, which
  its rack tier image holds, so a task on a rack is not sent torch. That holds
  for torch from PyPI: a pin with no local label is met by a PyTorch index's
  `+cpu` or `+cu130` build too, which is not the image's, and is sent.
- **Python 3.12 or later**, and xgboost 3.4 or later beside torch: an earlier
  xgboost brings another NCCL library over torch's, and `import torch` fails.

For the East-value API (eager methods, `coerce_to`, `to_numpy` / `to_torch`,
`@East.platform_function`), load the **east-py** skill.

## Related skills

- **e3** — required to run these: they need the python runtime, so wrap each
  call in an `e3.task` with a python runner (`{ runner: { runtime: 'east-py',
  platforms: ['east-py-datascience'] } }` — the typed runner resolves east-py
  from the project's `.venv`, no `uv run` wrapper needed). The GoogleOr,
  XGBoost and NeuralNet families also run on the C runtime (`{ runner: {
  runtime: 'east-c', platforms: ['east-c-std', 'east-c-datascience'] } }`, the
  package `@elaraai/east-c-datascience` beside the runner, the networks on
  libtorch): a task moves by changing its runner and nothing else. Nothing runs
  on the Node runtime.
- **east** — the language for objective functions, configs and results.
- **east-py** — the python runtime: East values as plain python data, eager
  methods, and the `@East.platform_function` on-ramp the direct calls live in.
- **east-ontology** — the decisions these models improve are the `decision`
  nodes of the business's economic ontology.
- **east-design** — place the forecast or optimisation in a decision-oriented
  architecture.
