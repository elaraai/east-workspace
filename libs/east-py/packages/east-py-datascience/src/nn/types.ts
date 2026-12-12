/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Neural-network East types (east-workspace#1357): tensors, networks,
 * operations, and running/training configurations.
 *
 * Mirrors `east_py_datascience/nn/types.py` field for field. The specification
 * both interpreters follow is `docs/neural-networks.md`.
 *
 * @module
 */

import {
    ArrayType,
    BooleanType,
    DictType,
    FloatType,
    IntegerType,
    NullType,
    OptionType,
    RecursiveType,
    SetType,
    StringType,
    StructType,
    VariantType,
    VectorType,
    type RecursiveTypeMarker,
} from "@elaraai/east";

// ============================================================================
// Tensors
// ============================================================================

/**
 * An element type: `float` (f64 at rest, f32 in flight: the networks' working
 * precision), `float64` (f64 throughout: running sums, hazards and samplers
 * that need it), `integer` (i64) or `boolean`. A `float` and a `float64`
 * operand of one element-wise operation answer `float64`, as torch promotes.
 */
export const NnDTypeType = VariantType({ float: NullType, float64: NullType, integer: NullType, boolean: NullType });

/** A float tensor: its shape and its elements in row-major order (`shape: []` is a scalar). */
export const TensorType = StructType({ shape: ArrayType(IntegerType), data: VectorType(FloatType) });

/** An integer tensor: its shape and its elements in row-major order. */
export const IntegerTensorType = StructType({ shape: ArrayType(IntegerType), data: VectorType(IntegerType) });

/** A boolean tensor: its shape and its elements in row-major order. */
export const BooleanTensorType = StructType({ shape: ArrayType(IntegerType), data: VectorType(BooleanType) });

/** A tensor of any element type: what a batch holds and what {@link nn_run} answers (`float` and `float64` both carry f64 data at rest). */
export const NnValueType = VariantType({
    float: TensorType, float64: TensorType, integer: IntegerTensorType, boolean: BooleanTensorType,
});

/** Input name → tensor; also {@link nn_run}'s result, output name → tensor. */
export const NnBatchType = DictType(StringType, NnValueType);

/** Weight name → float tensor. A network's own parameter `w` is `w`; a module called with prefix `enc` has `enc.w`, and prefix `""` keeps `w`. */
export const NnWeightsType = DictType(StringType, TensorType);

// ============================================================================
// The network
// ============================================================================

/** What an input must be: its element type and rank. */
export const NnInputSpecType = StructType({ dtype: NnDTypeType, rank: IntegerType });

/**
 * How {@link nn_init} draws a parameter: `zeros`, `ones`, `constant c`,
 * `normal σ` (the standard deviation), `uniform b` (on `(-b, b)`),
 * `xavier_uniform`, `xavier_normal`, `kaiming_uniform`, `kaiming_normal`
 * (fan-in `shape[1]·∏shape[2:]`, fan-out `shape[0]·∏shape[2:]`),
 * `trunc_normal σ` (`N(0, σ²)` truncated to `[-2σ, 2σ]`), or
 * `orthogonal g` (orthogonal matrix scaled by gain `g`, rank ≥ 2).
 */
export const NnInitType = VariantType({
    zeros: NullType,
    ones: NullType,
    constant: FloatType,
    normal: FloatType,
    uniform: FloatType,
    xavier_uniform: NullType,
    xavier_normal: NullType,
    kaiming_uniform: NullType,
    kaiming_normal: NullType,
    trunc_normal: FloatType,
    orthogonal: FloatType,
});

/**
 * A parameter: its shape, its initialisation, whether training moves it,
 * `decay`, its multiplier of the optimiser's `weight_decay` (1 the full decay,
 * 0 none: biases, norms and embeddings usually take 0), and `lr_scale`, its
 * multiplier of the scheduled learning rate (1.0 the base rate).
 */
export const NnParamSpecType = StructType({
    shape: ArrayType(IntegerType),
    init: NnInitType,
    trainable: BooleanType,
    decay: FloatType,
    lr_scale: FloatType,
});

/**
 * Post-softmax attention-weight dropout during training (strictly identity
 * when `training` is `false`):
 * - `none`: no attention dropout;
 * - `fused p`: ATen fused SDPA `dropout_p` (`O(T)` memory on `none`/`causal`/`segments`,
 *   device-seeded per step; torch dropout on `key_sets` pair weights);
 * - `deterministic p`: SplitMix64 counter-based mask over attention weights
 *   (bit-identical CPU ↔ CUDA; `O(pairs)` on `key_sets`, dense scores on others).
 */
export const NnAttentionDropoutType = VariantType({
    none: NullType,
    fused: FloatType,
    deterministic: FloatType,
});

/**
 * Which keys each query of an `attention` may attend to: `none` every key;
 * `causal` keys `j ≤ i`; `segments { ids, causal }` the keys sharing the
 * query's segment id (`ids` an integer operand shaped like the tokens), and
 * `j ≤ i` too when `causal`; `key_sets { ptr, keys }` an explicit key list per
 * query in CSR form (`ptr` of `Tq + 1` offsets into `keys`). A query with no
 * allowed key outputs zeros.
 */
export const NnMaskType = VariantType({
    none: NullType,
    causal: NullType,
    segments: StructType({ ids: StringType, causal: BooleanType }),
    key_sets: StructType({ ptr: StringType, keys: StringType }),
});

/** A segment reduction: `sum`, `mean`, `max` or `min`; an empty segment is 0. */
export const NnReduceType = VariantType({ sum: NullType, mean: NullType, max: NullType, min: NullType });

/** How `pad` fills: `zeros` (0, `false`) or `replicate` (the edge element). */
export const NnPadModeType = VariantType({ zeros: NullType, replicate: NullType });

/** The GELU form: `exact` (`½x(1 + erf(x/√2))`) or `tanh` (the tanh approximation). */
export const NnGeluType = VariantType({ exact: NullType, tanh: NullType });

/** A `constant` node's value: a rank-0 tensor of its case's dtype. */
export const NnConstantType = VariantType({ float: FloatType, float64: FloatType, integer: IntegerType, boolean: BooleanType });

/**
 * How `rotary` pairs the dimensions it turns, per head: `halves` pairs
 * dimension `i` with `i + dh/2` (the first half with the second), `interleaved`
 * pairs `2i` with `2i + 1` (neighbours). Weights trained one way need the
 * other's query and key columns permuted.
 */
export const NnRotaryType = VariantType({ halves: NullType, interleaved: NullType });

/** The forward pass's precision: `f32`, or `bf16` under autocast with f32 weights (`float64` tensors stay f64). */
export const NnPrecisionType = VariantType({ f32: NullType, bf16: NullType });

/** How a `loop` ends: `fixed n` iterations, or `until { output, max }`, a boolean rank-0 body output, at most `max` times. */
export const NnStepsType = VariantType({
    fixed: IntegerType,
    until: StructType({ output: StringType, max: IntegerType }),
});

const Name = StringType;

/**
 * The operation variant of a network whose sub-networks are `self` — the
 * `op` of every node. Each `StringType` field but `module`, `prefix`,
 * `subscripts` and the keys of `inputs`/`carried` is an **operand**: the name
 * of an input, a parameter or an earlier node (`node.out` for one tensor of a
 * `call` or a `loop`). The families, with the shapes and conventions stated
 * in `docs/neural-networks.md` §4:
 *
 * - indexing and layout: `gather`, `take_along`, `mask_select`, `mask_indices`,
 *   `repeat`, `range`, `searchsorted`, `embedding_bag`, `segment_reduce`,
 *   `segment_softmax`, `segment_log_softmax`, `scatter_add`, `concat`, `split`,
 *   `slice`, `pad`, `reshape`, `permute`, `broadcast`, `where`, `constant`, `cast`;
 * - dense: `linear`, `einsum`, `conv1d`, `avg_pool1d`, `upsample_nearest`,
 *   `layer_norm`, `group_norm`;
 * - element-wise: `add`, `sub`, `mul`, `div`, `pow`, `remainder`, `neg`, `abs`,
 *   `floor`, `ceil`, `round`, `exp`, `log`, `log1p`, `sqrt`, `softplus`,
 *   `sigmoid`, `tanh`, `relu`, `gelu`, `silu`, `clamp`, `sin`, `cos`,
 *   `nan_to_num`, `is_nan`, `normal_cdf`, `log_normal_cdf`, `normal_quantile`,
 *   `log1mexp`, the comparisons `eq`, `ne`, `lt`, `le`, `gt`, `ge`, and
 *   `logical_not`, `logical_and`, `logical_or`;
 * - along an axis: `sum`, `mean`, `max`, `min`, `logsumexp`, `softmax`,
 *   `log_softmax`, `cumsum`, `cummax`, `cummin`, `argmax`;
 * - attention: `attention` (its `segments` and `key_sets` masks evaluated in
 *   memory proportional to the allowed pairs), `rotary` (halves or interleaved);
 * - training and noise: `dropout`, `stop_gradient`, `random_normal`, `random_uniform`
 *   (each draw a function of the seed, the node, the row's key and the
 *   element: the same on every runner and device, whatever the batching);
 * - structure: `call` (a module under a weight prefix), `loop` (a body network
 *   iterated over carried values).
 *
 * @param self - The recursive marker of {@link NetType}
 * @returns The variant type of a node's operation
 */
export function nnOpType(self: RecursiveTypeMarker) {
    const unary = StructType({ x: Name });
    const binary = StructType({ a: Name, b: Name });
    const axis = StructType({ x: Name, axis: IntegerType });
    return VariantType({
        // indexing and layout
        gather: StructType({ table: Name, index: Name }),
        take_along: StructType({ x: Name, index: Name, axis: IntegerType }),
        mask_select: StructType({ x: Name, mask: Name }),
        mask_indices: StructType({ mask: Name }),
        repeat: StructType({ x: Name, counts: Name }),
        range: StructType({ start: IntegerType, stop: Name, step: IntegerType }),
        searchsorted: StructType({ sorted: Name, values: Name, right: BooleanType }),
        embedding_bag: StructType({ table: Name, index: Name, weights: OptionType(Name), segments: Name, size: Name }),
        segment_reduce: StructType({ x: Name, segments: Name, size: Name, reduce: NnReduceType }),
        segment_softmax: StructType({ x: Name, segments: Name }),
        segment_log_softmax: StructType({ x: Name, segments: Name }),
        scatter_add: StructType({ x: Name, index: Name, size: Name }),
        scatter_update: StructType({ target: Name, index: Name, values: Name }),
        concat: StructType({ inputs: ArrayType(Name), axis: IntegerType }),
        split: StructType({ x: Name, axis: IntegerType, sizes: ArrayType(IntegerType), part: IntegerType }),
        slice: StructType({ x: Name, axis: IntegerType, start: IntegerType, stop: OptionType(IntegerType) }),
        pad: StructType({ x: Name, axis: IntegerType, before: IntegerType, after: IntegerType, mode: NnPadModeType }),
        reshape: StructType({ x: Name, shape: ArrayType(IntegerType) }),
        permute: StructType({ x: Name, axes: ArrayType(IntegerType) }),
        broadcast: StructType({ x: Name, like: Name }),
        where: StructType({ cond: Name, a: Name, b: Name }),
        constant: StructType({ value: NnConstantType }),
        cast: StructType({ x: Name, dtype: NnDTypeType }),
        shape_of: StructType({ x: Name, axis: IntegerType }),
        // dense
        linear: StructType({ x: Name, weight: Name, bias: OptionType(Name) }),
        einsum: StructType({ subscripts: StringType, inputs: ArrayType(Name) }),
        conv1d: StructType({
            x: Name, weight: Name, bias: OptionType(Name), stride: IntegerType, dilation: IntegerType, groups: IntegerType,
        }),
        conv2d: StructType({
            x: Name, weight: Name, bias: OptionType(Name), stride: ArrayType(IntegerType), dilation: ArrayType(IntegerType), groups: IntegerType,
        }),
        avg_pool1d: StructType({ x: Name, kernel: IntegerType, stride: IntegerType }),
        max_pool1d: StructType({ x: Name, kernel: IntegerType, stride: IntegerType }),
        max_pool2d: StructType({ x: Name, kernel: ArrayType(IntegerType), stride: ArrayType(IntegerType) }),
        upsample_nearest: StructType({ x: Name, scale: IntegerType }),
        upsample_linear: StructType({ x: Name, scale: IntegerType }),
        layer_norm: StructType({ x: Name, weight: OptionType(Name), bias: OptionType(Name), eps: FloatType }),
        rms_norm: StructType({ x: Name, weight: OptionType(Name), eps: FloatType }),
        group_norm: StructType({ x: Name, groups: IntegerType, weight: OptionType(Name), bias: OptionType(Name), eps: FloatType }),
        // element-wise
        add: binary,
        sub: binary,
        mul: binary,
        div: binary,
        floor_div: binary,
        pow: binary,
        remainder: binary,
        maximum: binary,
        minimum: binary,
        neg: unary,
        abs: unary,
        floor: unary,
        ceil: unary,
        round: unary,
        exp: unary,
        expm1: unary,
        log: unary,
        log1p: unary,
        sqrt: unary,
        erf: unary,
        lgamma: unary,
        softplus: unary,
        sigmoid: unary,
        tanh: unary,
        relu: unary,
        gelu: StructType({ x: Name, approximate: NnGeluType }),
        silu: unary,
        clamp: StructType({ x: Name, min: OptionType(FloatType), max: OptionType(FloatType) }),
        sin: unary,
        cos: unary,
        nan_to_num: StructType({ x: Name, nan: FloatType, posinf: FloatType, neginf: FloatType }),
        is_nan: unary,
        is_finite: unary,
        normal_cdf: unary,
        log_normal_cdf: unary,
        normal_quantile: unary,
        log1mexp: unary,
        eq: binary,
        ne: binary,
        lt: binary,
        le: binary,
        gt: binary,
        ge: binary,
        logical_not: unary,
        logical_and: binary,
        logical_or: binary,
        // along an axis
        sum: axis,
        mean: axis,
        max: axis,
        min: axis,
        logsumexp: axis,
        softmax: axis,
        log_softmax: axis,
        cumsum: axis,
        cummax: axis,
        cummin: axis,
        argmax: axis,
        argmin: axis,
        argsort: StructType({ x: Name, axis: IntegerType, descending: BooleanType }),
        // attention
        attention: StructType({
            q: Name, k: Name, v: Name, heads: IntegerType, mask: NnMaskType, bias: OptionType(Name), scale: OptionType(FloatType), dropout: NnAttentionDropoutType,
        }),
        rotary: StructType({ x: Name, positions: Name, heads: IntegerType, base: FloatType, convention: NnRotaryType }),
        // training and noise
        dropout: StructType({ x: Name, p: FloatType }),
        stop_gradient: unary,
        random_normal: StructType({ like: Name, keys: OptionType(Name), dtype: OptionType(NnDTypeType) }),
        random_uniform: StructType({ like: Name, keys: OptionType(Name), dtype: OptionType(NnDTypeType) }),
        // structure
        call: StructType({
            module: StringType,
            prefix: StringType,
            inputs: DictType(StringType, Name),
            training: OptionType(BooleanType),
            precision: OptionType(NnPrecisionType),
        }),
        loop: StructType({
            body: self,
            carried: DictType(StringType, Name),
            inputs: DictType(StringType, Name),
            step: OptionType(StringType),
            steps: NnStepsType,
        }),
    });
}

/**
 * A network as data: `inputs` (name → element type and rank), `params`
 * (name → shape, initialisation, trainable), `modules` (name → sub-network,
 * applied by `call` under a weight prefix, or iterated by a `loop`), `nodes`
 * in dependency order (each a name and an operation of {@link nnOpType}) and
 * `outputs` (name → operand). Names of inputs and nodes hold no `.`;
 * parameter names may be dot-separated (e.g. `fc.weight`, `layers.0.conv.bias`).
 */
export const NetType = RecursiveType(self => StructType({
    inputs: DictType(StringType, NnInputSpecType),
    params: DictType(StringType, NnParamSpecType),
    modules: DictType(StringType, self),
    nodes: ArrayType(StructType({ name: StringType, op: nnOpType(self) })),
    outputs: DictType(StringType, StringType),
}));

/** Unrolled node struct type `{ name, op }` in a {@link NetType}. */
export const NnNodeType = NetType.node.fields.nodes.value;

/** Unrolled operation variant type for nodes in a {@link NetType}. */
export const NnOpType = NnNodeType.fields.op;

// ============================================================================
// Running and training
// ============================================================================

/** Where to run: `cpu`; `cuda`; `auto`, CUDA when the runtime's torch build finds a GPU, else the CPU. `cuda` is an error without one. */
export const NnDeviceType = VariantType({ cpu: NullType, cuda: NullType, auto: NullType });

/** {@link nn_run}'s configuration: the device, the seed of the random operations, whether dropout is on, and the forward precision. */
export const NnRunConfigType = StructType({
    device: NnDeviceType,
    seed: IntegerType,
    training: BooleanType,
    precision: NnPrecisionType,
});

/** The optimiser: AdamW with its learning rate, betas, epsilon and decoupled weight decay. */
export const NnOptimizerType = VariantType({
    adamw: StructType({ lr: FloatType, beta1: FloatType, beta2: FloatType, eps: FloatType, weight_decay: FloatType }),
});

/** What a schedule counts: `step` (every optimiser step, over `epochs × steps_per_epoch`) or `epoch` (the rate set at each epoch's start, over `epochs`). */
export const NnScheduleUnitType = VariantType({ step: NullType, epoch: NullType });

/**
 * The learning-rate schedule: `constant`; `warmup_linear` (rises over
 * `warmup_steps` of its `unit`, then holds); `warmup_cosine` (rises, then
 * decays by a cosine to `min_lr`); `reduce_on_plateau` (multiplies the base
 * rate by `factor`, clamped to `min_lr`, after `patience` epochs without the
 * monitored metric improving by more than `threshold`).
 */
export const NnScheduleType = VariantType({
    constant: NullType,
    warmup_cosine: StructType({ warmup_steps: IntegerType, min_lr: FloatType, unit: NnScheduleUnitType }),
    warmup_linear: StructType({ warmup_steps: IntegerType, unit: NnScheduleUnitType }),
    reduce_on_plateau: StructType({ factor: FloatType, patience: IntegerType, min_lr: FloatType, threshold: FloatType }),
});

/** What early stopping and validation metrics read: the output `value`, summed over the validation batches and divided by the sum of `weight` (a rank-0 output; 1 per batch when `none`). */
export const NnValidationType = StructType({ value: StringType, weight: OptionType(StringType) });

/** An exponential moving average of the weights: its `decay`, and whether it warms up (`min(decay, (1 + s)/(10 + s))` after `s` steps). */
export const NnEmaType = StructType({ decay: FloatType, warmup: BooleanType });

/** Which epoch's weights {@link nn_train} returns: `best` (lowest monitored metric) or `last` (final epoch's weights, or EMA weights when kept). */
export const NnSelectType = VariantType({ best: NullType, last: NullType });

/**
 * {@link nn_train}'s configuration: the scalar output `loss` minimised;
 * optional `loss_weight` (rank-0 output; skip backward, optimiser, LR, and
 * EMA when `<= 0`); `validation` early stopping reads (Σ value / Σ weight over
 * the validation batches in evaluation mode; the training loss when `none`);
 * optional named `metrics` evaluated in the same validation pass; the
 * optimiser and schedule; `clip_norm` and `ema` (options); `shuffle`, whether
 * each epoch runs the batches in a seeded permutation of its own; `epochs`;
 * `patience` (epochs without improvement before stopping; `none` never stops
 * early); `select` (`best` or `last` epoch's weights); `grad_accum_steps`
 * (micro-batches accumulated per optimiser step, ≥ 1); `precision`, `seed`,
 * `device`; `recompute`, the modules whose calls are recomputed in the
 * backward pass instead of keeping their activations; and `progress`, a line
 * on stderr every so many steps and per epoch (`none` is silent).
 */
export const NnTrainConfigType = StructType({
    loss: StringType,
    loss_weight: OptionType(StringType),
    validation: OptionType(NnValidationType),
    metrics: DictType(StringType, NnValidationType),
    optimizer: NnOptimizerType,
    schedule: NnScheduleType,
    clip_norm: OptionType(FloatType),
    ema: OptionType(NnEmaType),
    shuffle: BooleanType,
    epochs: IntegerType,
    patience: OptionType(IntegerType),
    select: NnSelectType,
    grad_accum_steps: IntegerType,
    precision: NnPrecisionType,
    seed: IntegerType,
    device: NnDeviceType,
    recompute: SetType(StringType),
    progress: OptionType(IntegerType),
});

/** One epoch of {@link nn_train}: its number (1-based), mean loss, validation value when measured, named validation metrics (`none` when Σ weight = 0 or no validation batches), and the base learning rate at its last step. */
export const NnTrainHistoryType = StructType({
    epoch: IntegerType,
    loss: FloatType,
    validation: OptionType(FloatType),
    metrics: DictType(StringType, OptionType(FloatType)),
    learning_rate: FloatType,
});

/** What {@link nn_train} answers: the selected epoch's weights (the EMA's when kept), one history entry per epoch run, and `best_epoch` (the best epoch for `select: best`, or `epochs_run` for `select: last`). */
export const NnTrainResultType = StructType({
    weights: NnWeightsType,
    history: ArrayType(NnTrainHistoryType),
    best_epoch: IntegerType,
});
