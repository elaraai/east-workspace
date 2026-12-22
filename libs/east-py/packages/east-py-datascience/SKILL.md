---
name: east-py-datascience
description: "Data science and machine learning platform functions for the East language (TypeScript types plus directly callable Python implementations, with Google OR-Tools, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS, Optuna, NeuralNet, and LLM inference also running natively on east-c-datascience). Use when an East program needs (1) optimization: MADS (derivative-free, NOMAD 4), Optuna (Bayesian TPE), Scipy, Google OR-Tools (constraint programming, vehicle routing, LP/MIP with exact duals, graphs); (2) machine learning: XGBoost, LightGBM, Gaussian processes, and neural networks as data with NeuralNet (trained/run by torch or east-c libtorch); (3) local LLM inference & LoRA fine-tuning via LLM (GGUF inference, schema-guided typed decoding, log-prob scoring on llama.cpp and PyTorch; generic typed SFT and GRPO with in-process East reward closures on PyTorch, exporting portable E3LLM001 LoRA blobs); (4) Bayesian and hierarchical models with PyMC (PyMC on east-py, native NUTS/HMC on east-c); (5) causal inference with DoWhy, EconML DML and ALE, or one declarative experiment with Causal.experiment (naive vs adjusted effect, overlap, robustness, an honesty verdict); (6) Sklearn preprocessing, metrics, GMM clustering, regressor chains and splits; (7) calling the east_py_datascience functions from python or an East.function body."
---

# East Data Science

Data science and machine learning platform functions for East: optimisation,
ML models, Bayesian and causal inference, and preprocessing. This is the
platform's **Reason** layer — a model earns its place by improving a decision
(a forecast or optimisation that feeds a `decision`), so wire its outputs
toward one. All functions run on the python runtime, and Google OR-Tools,
XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS, Optuna, NeuralNet, and
LLM inference run natively on the C runtime too (`east-c-datascience`, the same
names, types, portable model blobs and results; neural networks on libtorch and
LLM inference on llama.cpp): an e3 task uses an `east-c` runner for those 11
families or an `east-py` runner for all families including LLM fine-tuning
(`LLM.sft`, `LLM.grpo`, `LLM.exportGgufLora`) and Causal (see Related skills).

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
    ├─ MADS (derivative-free continuous optimisation; NOMAD 4 on the python and the C runtimes) → .optimize(objective, x0, bounds, constraints: Option, config)
    ├─ Optuna (Bayesian hyperparameter tuning; TPE on the python and the C runtimes) → .optimize()
    ├─ GoogleOr (OR-Tools; on the python and the C runtimes)
    │   ├─ CP-SAT → .cpsatSolve(), .cpsatSolveAll() · in columns .cpsatSolveColumns() (domains and linear rows as
    │   │   vectors, the other constraint kinds over named variables; values by index)
    │   ├─ Routing → .routingSolve() (TSP, CVRP, VRPTW, VRPPD)
    │   ├─ Linear → .linearSolve() (LP, MIP) · in columns .linearSolveColumns() (bounds, rows by row_ptr/col_ix/coeff
    │   │   and the objective as vectors — nothing crosses an element at a time; values by index) · with exact LP duals
    │   │   (`row_duals` + `reduced_costs`), MIP warm-start hints, and MathOpt fallback .linearSolveWithDuals() /
    │   │   .linearSolveColumnsWithDuals() · persistent incremental lexicographic LP/MIP with simplex basis warm-start,
    │   │   lazy-cut separation (`island_midpoint`), multi-group locks, and 4-stage recovery
    │   │   .linearSolveColumnsLexicographic() / .linearSolveLexicographic() (all on both python and C runtimes)
    │   └─ Graph → .minCostFlow(), .maxFlow(), .assignment() (dense cost matrix),
    │              .minCostAssignment() (sparse arcs, task capacity, opt-out penalty)
    ├─ Scipy (on the python and the C runtimes; portable E3INT001 / E3KDE001 blobs)
    │   ├─ Optimisation → .optimizeMinimize(), .optimizeMinimizeQuadratic(), .optimizeDualAnnealing()
    │   ├─ Statistics → .statsDescribe(), .statsPearsonr(), .statsSpearmanr(), .statsPercentile(), .statsPercentileOfScore(),
    │   │               .statsIqr(), .statsMedian(), .statsMad(), .statsRobust()
    │   ├─ Histogram / KDE → .histogram(), .kdeFit(), .kdeEvaluate()
    │   ├─ Curve fitting → .curveFit()
    │   └─ Interpolation → .interpolate1dFit(), .interpolate1dPredict()
    ├─ XGBoost (on the python and the C runtimes) → train .trainRegressor(), .trainClassifier(), .trainQuantile() ·
    │            predict .predict(), .predictClass(), .predictProba(), .predictQuantile(), .resave() — a model blob is XGBoost's
    │            own UBJSON model, so one trained on either runtime predicts on the other
    ├─ LightGBM (on the python and the C runtimes) → train .trainRegressor(), .trainClassifier() ·
    │            predict .predict(), .predictClass(), .predictProba(), .resave() — portable E3LGB001 blob, so one trained
    │            on either runtime predicts on the other
    ├─ NeuralNet — a network as East data (NetType: inputs, params with decay + lr_scale, modules, nodes, outputs;
    │   the operations of docs/neural-networks.md: gather/take_along/mask_select/mask_indices/repeat/range/searchsorted/
    │   shape_of/scatter_add/scatter_update, embedding_bag/segment ops [float/float64], linear/einsum/conv1d/conv2d/
    │   avg_pool1d/max_pool1d/max_pool2d/upsample_nearest/upsample_linear/layer_norm/rms_norm/group_norm, element-wise
    │   [float, float64, integer, boolean; floor_div/maximum/minimum/lgamma/expm1/erf/is_finite], axis reductions +
    │   argsort/argmin, attention with GQA/MQA, none/causal/segments/key_sets masks, sparse [pairs, heads]/[pairs, 1]
    │   bias with -inf masking, and dropout none/fused/deterministic, rotary, dropout, random_* [float/float64], call
    │   [per-call training & precision overrides], loop)
    │   → strictly East-only fluent builders inside East.function / @East.function (compiles to pure East IR for
    │     both east-py and east-c, dynamic b.if_/b.while_/b.for_ safe, PyTorch-compatible dot-separated param names,
    │     auto-param linear/conv1d/conv2d/layer_norm/rms_norm/group_norm/embedding, call(prefix="") default, typed
    │     East expressions everywhere): TS NeuralNet.build($, ($, g) => …) / NeuralNet.builder($) / trainConfig /
    │     runConfig / paramSpec / pack* / unwrap*; Python NetBuilder(b) / train_config / run_config / param_spec /
    │     pack_* / unwrap_* (zero-row/col safe matrices)
    │   → .init(net, seed) weights (including trunc_normal / orthogonal) · .train(net, weights, batches, validation,
    │     config) (per-param decay & lr_scale, loss_weight skip, select best/last, extra validation metrics dict,
    │     grad_accum_steps, warmup_cosine/warmup_linear/reduce_on_plateau, EMA, bf16/f32, recompute) ·
    │     .run(net, weights, batch, outputs, config) (f32/bf16) · .importTorch(blob, names) / .exportTorch(weights, names),
    │     each on the python runtime or on east-c (libtorch), CPU or CUDA — prepared form cached by weights identity;
    │     every random draw is a function of the seed, the node and the row's key
    ├─ LLM (local GGUF inference, schema-guided typed decoding, and PyTorch LoRA fine-tuning; portable E3LLM001
    │   GGUF LoRA blobs; chat protocols atem, chatml, llama3, raw; relative gguf_path resolved via EAST_LLM_MODEL_DIR
    │   with optional SHA-256 verification; types under LLM.Types.*)
    │   ├─ Inference (llama.cpp on east-c and PyTorch on east-py):
    │   │   ├─ Inspect → .info(model) (architecture, param_count, context_length, vocab_size, active_backends)
    │   │   ├─ Generate → .generate(model, adapter, messages, config) · .generateBatch(model, adapter, batches, config)
    │   │   ├─ Typed structured output → .generateTyped(T, model, adapter, messages, config) ·
    │   │   │   .generateBatchTyped(T, model, adapter, batches, config) (constrains output via Json.schema(T) and decodes
    │   │   │   strictly into Option<T> with RFC 6901 parse_error / parse_pointer; ATEM reasoning_effort Option separates
    │   │   │   private to=self reasoning from to=user JSON via lazy grammar activation)
    │   │   └─ Teacher-forced scoring → .scoreLogprobs(model, adapter, messages, config) → Array<Float>
    │   └─ Fine-tuning (python-only, `east-py-datascience[llm]`; emits portable E3LLM001 blobs):
    │       ├─ Supervised LoRA → .sft(T, model, initAdapter, train, eval, config) (targets are arbitrary JSON-form East T
    │       │   values; reasoning is Option<{ effort, text }>; supports rsLoRA, assistant_only_loss, gradient checkpointing,
    │       │   per-example weights)
    │       ├─ RLVR / GRPO → .grpo(T, C, model, initAdapter, prompts, rewardFn, config) (generic over output type T and
    │       │   verifier context C; decodes each rollout strictly into LLM.Types.TypedCandidateType(T) and invokes compiled
    │       │   East rewardFn(id, candidate, context) -> Float in-process)
    │       └─ Re-pack / re-scale adapter → .exportGgufLora(adapter, defaultScale)
    ├─ GP (Gaussian process regression; on the python and the C runtimes; portable E3GPR001 blob) → .train() · .predict(), .predictStd()
    ├─ Sklearn (on the python and the C runtimes; portable E3SCL001 / E3ENC001 / E3GMM001 / E3CHN001 blobs)
    │   ├─ Splitting → .split() (N-way, stratify, overlap, multi_overlap) · overlap filtering → .overlap()
    │   ├─ Scaling → .standardScalerFit/Transform(), .minMaxScalerFit/Transform(), .robustScalerFit/Transform()
    │   ├─ Encoding → .labelEncoderFit/Transform/InverseTransform(), .ordinalEncoderFit/Transform()
    │   ├─ Class weights → .computeClassWeight()
    │   ├─ Metrics → .computeMetrics(), .computeMetricsMulti() · .computeClassificationMetrics(),
    │   │   .computeClassificationMetricsMulti() · .rocAucScore(), .logLoss(), .confusionMatrix()
    │   ├─ Multi-target → .regressorChainTrain(), .regressorChainPredict() (over XGBoost, LightGBM, or GP)
    │   └─ GMM clustering → .gmmFit(), .gmmPredict(), .gmmPredictProba(), .gmmScoreSamples(), .gmmSample(), .gmmBic(),
    │       .gmmAic() · .silhouetteScore()
    ├─ PyMC (Bayesian inference; PyMC on python, native C++17 NUTS/HMC on east-c; portable E3PMC001 posterior blob)
    │   ├─ Train → .trainRegression(), .trainHierarchical(), .trainMultiLayer() · predict → .predict(), .predictDistribution()
    │   └─ Posterior → .posteriorSummary(), .posteriorSamples() · diagnostics → .diagnostics(), .posteriorPredictiveCheck()
    └─ Causal (one declarative experiment and an honesty verdict; python-only) — generic over the row struct: data is an
        Array<Struct> (fields = columns), the row type a type argument, config naming columns by field
        ├─ Did X change Y, and can I trust it? → .experiment([Row], data, config)
        │   (binary treatment; naive vs adjusted effect, confounder balance, propensity overlap, a placebo / E-value
        │   robustness check, and a verdict: causal / modest / adjustment_insufficient / non_identifiable_positivity /
        │   not_estimable; `adjusted` is none when the engine refuses. DoWhy / EconML / PyALE are internal.)
        └─ What real trial would confirm it? → .designValidation([Row], data, config, result, designConfig)
            (a randomised-trial recipe: sample size, split options, match-on categories, power curve, rationale)
        Honesty caveats: `causal` means robust to the observed backdoor set and the refuters that ran — not correctly
        signed, free of reverse causation or of unobserved confounding. overlap.support_strength (refused / thin /
        strong vs config.strong_overlap, default 0.55) tempers thin support to modest; opt-in config.evalue_floor folds
        a weak E-value (risk-ratio scale) into modest; opt-in config.expected_sign flags an implausibly signed effect
        (refutation.expected_sign_ok = some(false), verdict adjustment_insufficient). Clustered designs
        (bootstrap.cluster_column) cluster the placebo and the naive CI too.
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
import { MADS, Optuna, Sklearn, XGBoost, ModelBlobType } from "@elaraai/east-py-datascience";

MADS.Types.BoundsType          // { lower, upper } vectors
MADS.Types.ConfigType          // every field an Option: some(v) / none
MADS.Types.ConstraintType      // variant eb / pb over a constraint function
MADS.Types.ResultType          // { x_best, f_best, success, … }
Optuna.Types.ParamSpaceType    // one parameter's search space
Optuna.Types.StudyResultType
Sklearn.Types.SplitConfigType
XGBoost.Types.ModelBlobType    // a trained model
ModelBlobType                  // the union of every library's model blob, for an arbitrary trained model
```

A model blob round-trips across both runtimes: what a train function returns on
`east-py` or `east-c` is exactly what the predict functions take on either
runner — store it in a dataset or pass it between tasks.

## Common patterns

Search the index for a module's worked examples (`XGBoost train predict`,
`MADS optimize`, …); each config is a struct whose every field is an Option,
spelled `some(value)` or `none`. An optimiser's objective is an East function
of the decision vector, `East.function([VectorType(FloatType)], FloatType, …)`,
bound with `$.const` and passed with the start point, the bounds and the
config; the result carries `x_best` and `f_best` (see the Quick Start).

## NeuralNet Builders (Strictly East-only — TypeScript & Python)

Both TypeScript and Python ship strictly East-only fluent builders that build
`NetType`, `NnTrainConfigType`, `NnRunConfigType`, and `NnParamSpecType`
**inside `East.function` / `@East.function` bodies** (including dynamic
`$.if`/`$.while`/`$.for` and `b.if_`/`b.while_`/`b.for_` control flow), so
dynamic architectures compile cleanly to pure East IR and run natively on both
`east-py` and `east-c`. Auto-parameterised layers (`linear`, `conv1d`,
`conv2d`, `layer_norm`/`layerNorm`, `rms_norm`/`rmsNorm`,
`group_norm`/`groupNorm`, `embedding`) default to PyTorch-compatible `.`
parameter names (`fc.weight`, `layers.0.conv.bias`), `call` defaults to
`prefix=""` (no leading dot), and `pack_*`/`unwrap_*` (`pack*`/`unwrap*`)
convert East `Vector`/`Matrix` values to and from `NnValueType` (with zero-row
/ zero-col safe matrix unwrapping):

```typescript
// TypeScript: strictly East-only NeuralNet.build($, ($, g) => …) / trainConfig / runConfig / packFloat / unwrapFloatMatrix
import { East, IntegerType, MatrixType, FloatType } from "@elaraai/east";
import { NeuralNet } from "@elaraai/east-py-datascience";

const buildNet = East.function([IntegerType], NeuralNet.Types.NetType, ($, hidden) =>
    NeuralNet.build($, ($, g) => {
        g.module("block", (_$, m) => {
            const x = m.input("x", 2);
            const h = x.rmsNorm(hidden, { name: "norm" });
            return { y: x.add(h.linear(hidden, hidden, { name: "up" }).silu().linear(hidden, hidden, { name: "down" })) };
        });
        const x = g.input("x", 2), target = g.input("target", 2);
        const h = g.call("block", { x }, { prefix: "b0", training: false, precision: "f32" }).single();
        const pred = h.linear(hidden, 1, { name: "head", lrScale: 2.0 });
        const err = pred.sub(target);
        return { loss: err.mul(err).reshape([-1]).mean(0), pred };
    }),
);

// Inside an East.function body (accepts literals or already-typed East expressions):
const cfg = $.const(NeuralNet.trainConfig({
    loss: "loss", validation: "loss", lr: 1e-3, epochs: 20, gradAccumSteps: 2,
    schedule: { reduce_on_plateau: { factor: 0.5, patience: 3, minLr: 1e-5 } },
}));
const runCfg = $.const(NeuralNet.runConfig({ device: "auto", precision: "bf16" }));
const batch = $.const(East.Dict.fromEntries([["x", NeuralNet.packFloat(xMat)]]));
```

```python
# Python: strictly East-only NetBuilder(b) + TensorRef operators + train_config / run_config / pack_* / unwrap_*
from east import ArrayType, East, FloatType, IntegerType, MatrixType, StringType
from east_py_datascience.nn import (
    NetBuilder, NetType, NnBatchType, nn_init, nn_run, nn_train,
    pack_float, run_config, train_config, unwrap_float_matrix,
)

@East.function([ArrayType(IntegerType)], NetType)
def build_mlp(b, dims):
    g = NetBuilder(b)
    x, target = g.input("x", 2), g.input("target", 2)
    h = g.let(x)
    i = b.let(0)
    n = b.const(dims.size() - 1)

    def _layer(lb, _l):
        in_d = lb.const(dims.get(i))
        out_d = lb.const(dims.get(i + 1))
        with g.block(lb):
            nxt = h.linear(in_d, out_d, name=East.str("layers.", i)).silu()
            lb.assign(h.name, nxt.name)
        lb.assign(i, i + 1)

    b.while_(i < n, _layer)
    pred = h.linear(dims.get(n), 1, name="head", lr_scale=2.0)
    loss = ((pred - target) ** 2).reshape(-1).mean(0)
    return g.build({"loss": loss, "pred": pred})

# Calling build_mlp([8, 16, 16]) directly from Python runs the compiled East function and returns a NetType value.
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
  `llm_generate_typed(AnswerType, model, adapter, messages, config)`,
  `llm_finetune_sft(AnswerType, model, init_adapter, train, eval_, config)`,
  `llm_finetune_grpo(AnswerType, CtxType, model, init_adapter, prompts, reward_fn, config)`.
  From python, `causal_experiment(rows, config)` reads the values directly, while
  the LLM generic factories take `(None, T)` / `(None, T, C)` first (e.g.
  `llm_generate_typed(None, AnswerType)(model, adapter, messages, config)`).
- Optional dependencies gate at call time: a function raises
  `NotImplementedError` naming the missing extra (`east-py-datascience[causal]`,
  `east-py-datascience[llm]`).
- **Ask for torch through the extras**
  (`elaraai-east-py-datascience[torch]` or `elaraai-east-py-datascience[llm]`), and list no `torch` of the
  project's own: the extras pin the torch the release was tested with, which
  its rack tier image holds, so a task on a rack is not sent torch. That holds
  for torch from PyPI: a pin with no local label is met by a PyTorch index's
  `+cpu` or `+cu130` build too, which is not the image's, and is sent.
- **Python 3.12 or later**, and xgboost 3.4 or later beside torch: an earlier
  xgboost brings another NCCL library over torch's, and `import torch` fails.

For the East-value API (eager methods, `coerce_to`, `to_numpy` / `to_torch`,
`@East.platform_function`), load the **east-py** skill.

## Related skills

- **e3** — required to run these: wrap each call in an `e3.task` with an
  `east-c` runner (`{ runner: { runtime: 'east-c', platforms: ['east-c-std',
  'east-c-datascience'] } }`, via `@elaraai/east-c-datascience`) for the 11
  native families (GoogleOr, XGBoost, LightGBM, GP, Scipy, Sklearn, PyMC, MADS,
  Optuna, NeuralNet on libtorch, and LLM inference on llama.cpp — 100/105
  platform functions), or a python
  runner (`{ runner: { runtime: 'east-py', platforms: ['east-py-datascience'] } }`)
  for all families including LLM fine-tuning and Causal. A task moves between runners by changing
  its runner and nothing else; portable model blobs (including `E3LLM001` GGUF
  LoRA adapters) interchange cleanly between both. Nothing runs on the Node runtime.
- **east** — the language for objective functions, configs and results.
- **east-py** — the python runtime: East values as plain python data, eager
  methods, and the `@East.platform_function` on-ramp the direct calls live in.
- **east-ontology** — the decisions these models improve are the `decision`
  nodes of the business's economic ontology.
- **east-design** — place the forecast or optimisation in a decision-oriented
  architecture.
