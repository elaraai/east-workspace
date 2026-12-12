/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Neural networks as East data (east-workspace#1357).
 *
 * A network is a value of {@link NetType}: its inputs, its parameters, the
 * sub-networks it holds, its nodes in dependency order and the outputs it
 * names. Its weights are a `Dict<String, TensorType>` stored like any other
 * dataset. {@link nn_init} draws weights, {@link nn_train} trains them and
 * {@link nn_run} runs the network, on the python runtime (torch) or on the C
 * runtime (`east-c-datascience`, on libtorch), CPU or CUDA by the torch build
 * linked: one definition, the same kernels, the same answers.
 *
 * The specification both interpreters follow — every operation's shapes and
 * conventions — is `docs/neural-networks.md` in this package.
 *
 * @module
 */

import {
    ArrayType,
    BlobType,
    DictType,
    East,
    IntegerType,
    StringType,
} from "@elaraai/east";
import {
    BooleanTensorType,
    IntegerTensorType,
    NetType,
    NnAttentionDropoutType,
    NnBatchType,
    NnConstantType,
    NnDTypeType,
    NnDeviceType,
    NnEmaType,
    NnGeluType,
    NnInitType,
    NnInputSpecType,
    NnMaskType,
    NnNodeType,
    NnOpType,
    NnOptimizerType,
    NnPadModeType,
    NnParamSpecType,
    NnPrecisionType,
    NnReduceType,
    NnRotaryType,
    NnRunConfigType,
    NnScheduleType,
    NnScheduleUnitType,
    NnSelectType,
    NnStepsType,
    NnTrainConfigType,
    NnTrainHistoryType,
    NnTrainResultType,
    NnValidationType,
    NnValueType,
    NnWeightsType,
    TensorType,
    nnOpType,
} from "./types.js";
import {
    MultiOutputRef,
    NetBuilder,
    TensorRef,
    buildNet,
    createNetBuilder,
    packBool,
    packFloat,
    packFloat64,
    packInt,
    paramSpec,
    runConfig,
    trainConfig,
    unwrapBool,
    unwrapBoolMatrix,
    unwrapBoolVector,
    unwrapFloat,
    unwrapFloat64,
    unwrapFloat64Matrix,
    unwrapFloat64Vector,
    unwrapFloatMatrix,
    unwrapFloatVector,
    unwrapInt,
    unwrapIntMatrix,
    unwrapIntVector,
} from "./builder.js";

// Re-export all NN East types
export {
    BooleanTensorType,
    IntegerTensorType,
    NetType,
    NnAttentionDropoutType,
    NnBatchType,
    NnConstantType,
    NnDTypeType,
    NnDeviceType,
    NnEmaType,
    NnGeluType,
    NnInitType,
    NnInputSpecType,
    NnMaskType,
    NnNodeType,
    NnOpType,
    NnOptimizerType,
    NnPadModeType,
    NnParamSpecType,
    NnPrecisionType,
    NnReduceType,
    NnRotaryType,
    NnRunConfigType,
    NnScheduleType,
    NnScheduleUnitType,
    NnSelectType,
    NnStepsType,
    NnTrainConfigType,
    NnTrainHistoryType,
    NnTrainResultType,
    NnValidationType,
    NnValueType,
    NnWeightsType,
    TensorType,
    nnOpType,
};

// ============================================================================
// Platform functions
// ============================================================================

/** Draw a network's weights from a seed: every weight it reaches, by name. */
export const nn_init = East.platform("nn_init", [NetType, IntegerType], NnWeightsType);

/** Train a network's weights with torch, on either runtime. */
export const nn_train = East.platform(
    "nn_train",
    [NetType, NnWeightsType, ArrayType(NnBatchType), ArrayType(NnBatchType), NnTrainConfigType],
    NnTrainResultType,
);

/** Run a network on a batch and answer the outputs asked for, on either runtime. */
export const nn_run = East.platform(
    "nn_run",
    [NetType, NnWeightsType, NnBatchType, ArrayType(StringType), NnRunConfigType],
    NnBatchType,
);

/**
 * Read a torch state dict (`torch.save`'s bytes) as weights: each tensor
 * under the weight name `names` maps its torch name to, or its torch name
 * when unmapped (`names`: weight name → torch name). Float tensors of any
 * precision; float32 arrives exactly.
 */
export const nn_import_torch = East.platform(
    "nn_import_torch",
    [BlobType, DictType(StringType, StringType)],
    NnWeightsType,
);

/**
 * Write weights as a torch state dict (`torch.save`'s bytes, float32
 * tensors, each under `names`' torch name for the weight, or the weight's
 * own name) that python's `torch.load` and {@link nn_import_torch} read.
 */
export const nn_export_torch = East.platform(
    "nn_export_torch",
    [NnWeightsType, DictType(StringType, StringType)],
    BlobType,
);

/** The neural-network types, under one name. */
export const NeuralNetTypes = {
    NnDTypeType,
    TensorType,
    IntegerTensorType,
    BooleanTensorType,
    NnValueType,
    NnBatchType,
    NnWeightsType,
    NnInputSpecType,
    NnInitType,
    NnParamSpecType,
    NnAttentionDropoutType,
    NnMaskType,
    NnReduceType,
    NnPadModeType,
    NnGeluType,
    NnConstantType,
    NnRotaryType,
    NnStepsType,
    NetType,
    NnOpType,
    NnNodeType,
    NnDeviceType,
    NnRunConfigType,
    NnOptimizerType,
    NnScheduleUnitType,
    NnScheduleType,
    NnValidationType,
    NnEmaType,
    NnSelectType,
    NnPrecisionType,
    NnTrainConfigType,
    NnTrainHistoryType,
    NnTrainResultType,
} as const;

/**
 * Neural networks as East data: one definition, run by torch and by east-c.
 *
 * Build a {@link NetType} value inside an `East.function` with
 * {@link NeuralNet.builder} or {@link NeuralNet.build} — a two-layer
 * perceptron, a transformer over ragged grouped sequences, a conditioned
 * U-Net — and hand it to these functions with its weights. Every operation's
 * shapes and conventions are in `docs/neural-networks.md`.
 */
export const NeuralNet = {
    /**
     * Draw a network's weights.
     *
     * Every weight the network reaches is drawn in sorted name order from a
     * generator seeded with `seed`, as each parameter's `init` says: the same
     * weights for a seed on either runtime.
     *
     * @param net - The network
     * @param seed - The generator's seed
     * @returns The weights, by name
     *
     * @example
     * ```ts
     * // A linear layer y = x·Wᵀ + b, its weight drawn Xavier-uniform, its bias zero
     * const net = $.const(NeuralNet.build($, (_$, g) => {
     *     const x = g.input("x", 2n);
     *     return { y: x.linear(2n, 3n, { name: "fc" }) };
     * }));
     * const weights = $.const(NeuralNet.init(net, 7n));
     * // weights.get("fc.weight").shape is [3, 2]; weights.get("fc.bias").data is three zeros
     * ```
     */
    init: nn_init,

    /**
     * Train a network's weights with torch, on either runtime.
     *
     * Each epoch runs every batch once (in order, or in a seeded permutation
     * of its own with `shuffle`) in training mode, minimising the scalar
     * output `config.loss` by AdamW under the schedule, each parameter's
     * weight decay scaled by its `decay`; the `validation` value, summed over
     * the validation batches and divided by the summed weights, drives early
     * stopping. Answers the best epoch's weights, the history and the best
     * epoch.
     *
     * @param net - The network, with a rank-0 float output to minimise
     * @param weights - The starting weights ({@link nn_init}'s, or a checkpoint)
     * @param batches - The training batches, one optimiser step each
     * @param validation_batches - The validation batches (may be empty)
     * @param config - The training configuration
     * @returns The trained weights, one history entry per epoch, the best epoch
     *
     * @example
     * ```ts
     * const config = $.const(NeuralNet.trainConfig({
     *     loss: "loss", lr: 0.01, clipNorm: 1.0, epochs: 50n, device: "cpu",
     * }));
     * const result = $.const(NeuralNet.train(net, NeuralNet.init(net, 0n), batches, [], config));
     * // result.history.get(49n).loss is below result.history.get(0n).loss
     * ```
     */
    train: nn_train,

    /**
     * Run a network on a batch and answer the outputs asked for.
     *
     * Only the nodes those outputs need are evaluated. The network is
     * prepared once per distinct value and weights, so a program calling it
     * thousands of times pays for the forward pass alone. `cuda` needs a torch
     * build with CUDA and a GPU on the host; `auto` falls back to the CPU.
     *
     * @param net - The network
     * @param weights - Its weights, by name
     * @param batch - Every input the network declares
     * @param outputs - Names from the network's `outputs`
     * @param config - The device, the seed of the random operations, whether dropout is on
     * @returns Each asked output by its name
     *
     * @example
     * ```ts
     * const batch = $.const(new Map([
     *     ["x", NeuralNet.packFloat(xMat)],
     * ]), NeuralNet.Types.NnBatchType);
     * const config = $.const(NeuralNet.runConfig({ device: "cpu" }));
     * const out = $.const(NeuralNet.run(net, weights, batch, ["y"], config));
     * const yMat = $.const(NeuralNet.unwrapFloatMatrix(out.get("y")));
     * ```
     */
    run: nn_run,

    /**
     * Read a torch state dict as weights.
     *
     * The blob is `torch.save`'s bytes (a state dict of float tensors); each
     * tensor becomes the weight `names` maps its torch name to, or keeps its
     * torch name. A torch-trained model runs here once its names are mapped
     * onto the network's parameters.
     *
     * @param blob - `torch.save`'s bytes
     * @param names - Weight name → torch name (a torch name not mapped keeps itself)
     * @returns The weights, by name
     */
    importTorch: nn_import_torch,

    /**
     * Write weights as a torch state dict.
     *
     * The bytes are `torch.save`'s, float32 tensors under `names`' torch
     * name for each weight (or the weight's own name), so python's
     * `torch.load` reads them and {@link nn_import_torch} reads them back
     * exactly.
     *
     * @param weights - The weights, by name
     * @param names - Weight name → torch name
     * @returns `torch.save`'s bytes
     */
    exportTorch: nn_export_torch,

    /** Create a strictly East-only {@link NetBuilder} bound to the current block `$`. */
    builder: createNetBuilder,

    /** Build a {@link NetType} East expression via a block-first callback `($, g) => outputs`. */
    build: buildNet,

    /** Build an {@link NnTrainConfigType} East expression with sensible defaults. */
    trainConfig,

    /** Build an {@link NnRunConfigType} East expression with sensible defaults. */
    runConfig,

    /** Build an {@link NnParamSpecType} East expression with sensible defaults. */
    paramSpec,

    /** Pack a float vector, matrix, or scalar into {@link NnValueType} (`float` case). */
    packFloat,

    /** Pack a float vector, matrix, or scalar into {@link NnValueType} (`float64` case). */
    packFloat64,

    /** Pack an integer vector, matrix, or scalar into {@link NnValueType} (`integer` case). */
    packInt,

    /** Pack a boolean vector, matrix, or scalar into {@link NnValueType} (`boolean` case). */
    packBool,

    /** Extract {@link TensorType} from a `float` {@link NnValueType}. */
    unwrapFloat,

    /** Extract {@link TensorType} from a `float64` {@link NnValueType}. */
    unwrapFloat64,

    /** Extract {@link IntegerTensorType} from an `integer` {@link NnValueType}. */
    unwrapInt,

    /** Extract {@link BooleanTensorType} from a `boolean` {@link NnValueType}. */
    unwrapBool,

    /** Extract flat `Vector<Float>` data from a `float` {@link NnValueType}. */
    unwrapFloatVector,

    /** Extract flat `Vector<Float>` data from a `float64` {@link NnValueType}. */
    unwrapFloat64Vector,

    /** Extract flat `Vector<Integer>` data from an `integer` {@link NnValueType}. */
    unwrapIntVector,

    /** Extract flat `Vector<Boolean>` data from a `boolean` {@link NnValueType}. */
    unwrapBoolVector,

    /** Extract a rank-2 `float` {@link NnValueType} as `Matrix<Float>` (zero-row/col safe). */
    unwrapFloatMatrix,

    /** Extract a rank-2 `float64` {@link NnValueType} as `Matrix<Float>` (zero-row/col safe). */
    unwrapFloat64Matrix,

    /** Extract a rank-2 `integer` {@link NnValueType} as `Matrix<Integer>` (zero-row/col safe). */
    unwrapIntMatrix,

    /** Extract a rank-2 `boolean` {@link NnValueType} as `Matrix<Boolean>` (zero-row/col safe). */
    unwrapBoolMatrix,

    /** The neural-network types. */
    Types: NeuralNetTypes,
} as const;

export {
    MultiOutputRef,
    NetBuilder,
    TensorRef,
    buildNet,
    createNetBuilder,
    packBool,
    packFloat,
    packFloat64,
    packInt,
    paramSpec,
    runConfig,
    trainConfig,
    unwrapBool,
    unwrapBoolMatrix,
    unwrapBoolVector,
    unwrapFloat,
    unwrapFloat64,
    unwrapFloat64Matrix,
    unwrapFloat64Vector,
    unwrapFloatMatrix,
    unwrapFloatVector,
    unwrapInt,
    unwrapIntMatrix,
    unwrapIntVector,
};
export type {
    AttentionOptions,
    BoolInput,
    CallOptions,
    ConvLayerOptions,
    EmbeddingLayerOptions,
    FloatInput,
    IntArrayInput,
    IntInput,
    LinearLayerOptions,
    NetBuildCallback,
    NetBuilderOptions,
    NnAttentionDropoutSpec,
    NnDTypeName,
    NnDeviceName,
    NnEmaSpec,
    NnInitSpec,
    NnMaskSpec,
    NnPrecisionName,
    NnScheduleSpec,
    NnStepsSpec,
    NnValidationSpec,
    NormLayerOptions,
    OptInput,
    ParamOptions,
    RefDictInput,
    RunConfigOptions,
    StrArrayInput,
    StrInput,
    StrSetInput,
    TensorOrScalar,
    TrainConfigOptions,
} from "./builder.js";
