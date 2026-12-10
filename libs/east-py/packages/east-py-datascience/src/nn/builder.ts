/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Host-side ergonomic builder utilities for constructing {@link NetType},
 * {@link NnTrainConfigType}, and {@link NnRunConfigType} values without
 * hand-assembling raw maps, variants, and 18-field structs.
 *
 * Pure TypeScript, zero wire or runtime impact: {@link buildNet} /
 * {@link NeuralNet.build} emits an ordinary JS representation accepted
 * directly by `$.let(net, NeuralNet.Types.NetType)` and runs identically on
 * both `east-py` and `east-c`.
 *
 * @module
 */

import { variant, some, none, type ValueTypeOf } from "@elaraai/east";
import type {
    NetType,
    NnAttentionDropoutType,
    NnConstantType,
    NnDeviceType,
    NnDTypeType,
    NnEmaType,
    NnGeluType,
    NnInitType,
    NnInputSpecType,
    NnMaskType,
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
    NnValidationType,
} from "./nn.js";

/** Element type name accepted by {@link NetBuilder}. */
export type NnDTypeName = "float" | "float64" | "integer" | "boolean";

/** Precision name accepted by {@link runConfig}, {@link trainConfig}, and `call`. */
export type NnPrecisionName = "f32" | "bf16";

/** Device name accepted by {@link runConfig} and {@link trainConfig}. */
export type NnDeviceName = "cpu" | "cuda" | "auto";

/** Parameter initialiser shorthand accepted by {@link NetBuilder.param} and layer helpers. */
export type NnInitSpec =
    | "zeros"
    | "ones"
    | "xavier_uniform"
    | "xavier_normal"
    | "kaiming_uniform"
    | "kaiming_normal"
    | { constant: number }
    | { normal: number }
    | { uniform: number }
    | { trunc_normal: number }
    | { orthogonal: number };

/** Attention mask shorthand accepted by {@link NetBuilder.attention}. */
export type NnMaskSpec =
    | "none"
    | "causal"
    | { segments: { ids: string; causal?: boolean } }
    | { key_sets: { ptr: string; keys: string } };

/** Attention dropout shorthand accepted by {@link NetBuilder.attention}. */
export type NnAttentionDropoutSpec =
    | "none"
    | { fused: number }
    | { deterministic: number };

/** Options for {@link NetBuilder.param}. */
export interface ParamOptions {
    init?: NnInitSpec | undefined;
    trainable?: boolean | undefined;
    decay?: number | undefined;
    lrScale?: number | undefined;
}

/** Options for {@link NetBuilder.linear}. */
export interface LinearLayerOptions {
    name?: string | undefined;
    bias?: boolean | undefined;
    init?: NnInitSpec | undefined;
    biasInit?: NnInitSpec | undefined;
    trainable?: boolean | undefined;
    decay?: number | undefined;
    biasDecay?: number | undefined;
    lrScale?: number | undefined;
}

/** Options for {@link NetBuilder.layerNorm}, {@link NetBuilder.rmsNorm}, and {@link NetBuilder.groupNorm}. */
export interface NormLayerOptions {
    name?: string | undefined;
    affine?: boolean | undefined;
    eps?: number | undefined;
    trainable?: boolean | undefined;
    decay?: number | undefined;
    lrScale?: number | undefined;
}

/** Options for {@link NetBuilder.conv1d} and {@link NetBuilder.conv2d}. */
export interface ConvLayerOptions {
    name?: string | undefined;
    bias?: boolean | undefined;
    stride?: number | [number, number] | undefined;
    dilation?: number | [number, number] | undefined;
    groups?: number | undefined;
    init?: NnInitSpec | undefined;
    trainable?: boolean | undefined;
    decay?: number | undefined;
    lrScale?: number | undefined;
}

/** Options for {@link NetBuilder.attention}. */
export interface AttentionOptions {
    name?: string | undefined;
    mask?: NnMaskSpec | undefined;
    bias?: string | undefined;
    scale?: number | undefined;
    dropout?: NnAttentionDropoutSpec | undefined;
}

/** Options for {@link NetBuilder.call}. */
export interface CallOptions {
    name?: string | undefined;
    training?: boolean | undefined;
    precision?: NnPrecisionName | undefined;
}

/** Handle returned by {@link NetBuilder.call} and {@link NetBuilder.loop}. */
export interface MultiOutputHandle {
    /** Node name (selects the single output directly if the module/loop has only one). */
    readonly name: string;
    /** Operand `"<node>.<output>"` selecting one named output of the call or loop. */
    out(outputName: string): string;
}

/** Schedule shorthand accepted by {@link trainConfig}. */
export type NnScheduleSpec =
    | "constant"
    | { warmup_cosine: { warmupSteps: number | bigint; minLr?: number | undefined; unit?: "step" | "epoch" | undefined } }
    | { warmup_linear: { warmupSteps: number | bigint; unit?: "step" | "epoch" | undefined } }
    | { reduce_on_plateau: { factor: number; patience: number | bigint; minLr?: number | undefined; threshold?: number | undefined } };

/** Options for {@link runConfig}. */
export interface RunConfigOptions {
    device?: NnDeviceName | undefined;
    seed?: number | bigint | undefined;
    training?: boolean | undefined;
    precision?: NnPrecisionName | undefined;
}

/** Options for {@link trainConfig}. */
export interface TrainConfigOptions {
    loss: string;
    lossWeight?: string | undefined;
    validation?: string | { value: string; weight?: string | undefined } | undefined;
    metrics?: Record<string, string | { value: string; weight?: string | undefined }> | undefined;
    lr?: number | undefined;
    beta1?: number | undefined;
    beta2?: number | undefined;
    eps?: number | undefined;
    weightDecay?: number | undefined;
    schedule?: NnScheduleSpec | undefined;
    clipNorm?: number | undefined;
    ema?: { decay: number; warmup?: boolean | undefined } | undefined;
    shuffle?: boolean | undefined;
    epochs?: number | bigint | undefined;
    patience?: number | bigint | undefined;
    select?: "best" | "last" | undefined;
    gradAccumSteps?: number | bigint | undefined;
    precision?: NnPrecisionName | undefined;
    seed?: number | bigint | undefined;
    device?: NnDeviceName | undefined;
    recompute?: Iterable<string> | undefined;
    progress?: number | bigint | undefined;
}

type NetValue = ValueTypeOf<typeof NetType>;
type OpValue = NetValue["nodes"][number]["op"];

function toBigInt(n: number | bigint): bigint {
    return typeof n === "bigint" ? n : BigInt(n);
}

function encodeInit(init: NnInitSpec): ValueTypeOf<typeof NnInitType> {
    if (typeof init === "string") return variant(init, null);
    if ("constant" in init) return variant("constant", init.constant);
    if ("normal" in init) return variant("normal", init.normal);
    if ("uniform" in init) return variant("uniform", init.uniform);
    if ("trunc_normal" in init) return variant("trunc_normal", init.trunc_normal);
    return variant("orthogonal", init.orthogonal);
}

function encodeMask(mask: NnMaskSpec): ValueTypeOf<typeof NnMaskType> {
    if (mask === "none") return variant("none", null);
    if (mask === "causal") return variant("causal", null);
    if ("segments" in mask) return variant("segments", { ids: mask.segments.ids, causal: mask.segments.causal ?? false });
    return variant("key_sets", { ptr: mask.key_sets.ptr, keys: mask.key_sets.keys });
}

function encodeAttentionDropout(drop: NnAttentionDropoutSpec): ValueTypeOf<typeof NnAttentionDropoutType> {
    if (drop === "none") return variant("none", null);
    if ("fused" in drop) return variant("fused", drop.fused);
    return variant("deterministic", drop.deterministic);
}

/** Build a parameter specification value for {@link NnParamSpecType}. */
export function paramSpec(
    shape: readonly (number | bigint)[],
    opts: ParamOptions = {},
): ValueTypeOf<typeof NnParamSpecType> {
    const init = opts.init ?? (shape.length >= 2 ? "xavier_uniform" : "zeros");
    const decay = opts.decay ?? (shape.length >= 2 ? 1.0 : 0.0);
    return {
        shape: shape.map(toBigInt),
        init: encodeInit(init),
        trainable: opts.trainable ?? true,
        decay,
        lr_scale: opts.lrScale ?? 1.0,
    };
}

/** Build an {@link NnRunConfigType} value with sensible defaults (`auto`, `seed: 0`, `training: false`, `f32`). */
export function runConfig(opts: RunConfigOptions = {}): ValueTypeOf<typeof NnRunConfigType> {
    return {
        device: variant(opts.device ?? "auto", null) as ValueTypeOf<typeof NnDeviceType>,
        seed: toBigInt(opts.seed ?? 0),
        training: opts.training ?? false,
        precision: variant(opts.precision ?? "f32", null) as ValueTypeOf<typeof NnPrecisionType>,
    };
}

/** Build an {@link NnTrainConfigType} value with sensible defaults for every optional field. */
export function trainConfig(opts: TrainConfigOptions): ValueTypeOf<typeof NnTrainConfigType> {
    const toVal = (v: string | { value: string; weight?: string | undefined }): ValueTypeOf<typeof NnValidationType> =>
        typeof v === "string"
            ? { value: v, weight: none }
            : { value: v.value, weight: v.weight !== undefined ? some(v.weight) : none };

    const metricsMap = new Map<string, ValueTypeOf<typeof NnValidationType>>();
    if (opts.metrics) {
        for (const [k, v] of Object.entries(opts.metrics)) {
            metricsMap.set(k, toVal(v));
        }
    }

    const schedSpec = opts.schedule ?? "constant";
    let schedule: ValueTypeOf<typeof NnScheduleType>;
    if (schedSpec === "constant") {
        schedule = variant("constant", null);
    } else if ("warmup_cosine" in schedSpec) {
        schedule = variant("warmup_cosine", {
            warmup_steps: toBigInt(schedSpec.warmup_cosine.warmupSteps),
            min_lr: schedSpec.warmup_cosine.minLr ?? 0.0,
            unit: variant(schedSpec.warmup_cosine.unit ?? "step", null) as ValueTypeOf<typeof NnScheduleUnitType>,
        });
    } else if ("warmup_linear" in schedSpec) {
        schedule = variant("warmup_linear", {
            warmup_steps: toBigInt(schedSpec.warmup_linear.warmupSteps),
            unit: variant(schedSpec.warmup_linear.unit ?? "step", null) as ValueTypeOf<typeof NnScheduleUnitType>,
        });
    } else {
        schedule = variant("reduce_on_plateau", {
            factor: schedSpec.reduce_on_plateau.factor,
            patience: toBigInt(schedSpec.reduce_on_plateau.patience),
            min_lr: schedSpec.reduce_on_plateau.minLr ?? 0.0,
            threshold: schedSpec.reduce_on_plateau.threshold ?? 0.0,
        });
    }

    const optimizer: ValueTypeOf<typeof NnOptimizerType> = variant("adamw", {
        lr: opts.lr ?? 1e-3,
        beta1: opts.beta1 ?? 0.9,
        beta2: opts.beta2 ?? 0.999,
        eps: opts.eps ?? 1e-8,
        weight_decay: opts.weightDecay ?? 0.0,
    });

    const ema: ValueTypeOf<typeof NnTrainConfigType>["ema"] =
        opts.ema !== undefined ? some({ decay: opts.ema.decay, warmup: opts.ema.warmup ?? false } as ValueTypeOf<typeof NnEmaType>) : none;

    return {
        loss: opts.loss,
        loss_weight: opts.lossWeight !== undefined ? some(opts.lossWeight) : none,
        validation: opts.validation !== undefined ? some(toVal(opts.validation)) : none,
        metrics: metricsMap,
        optimizer,
        schedule,
        clip_norm: opts.clipNorm !== undefined ? some(opts.clipNorm) : none,
        ema,
        shuffle: opts.shuffle ?? false,
        epochs: toBigInt(opts.epochs ?? 1),
        patience: opts.patience !== undefined ? some(toBigInt(opts.patience)) : none,
        select: variant(opts.select ?? "best", null) as ValueTypeOf<typeof NnSelectType>,
        grad_accum_steps: toBigInt(opts.gradAccumSteps ?? 1),
        precision: variant(opts.precision ?? "f32", null) as ValueTypeOf<typeof NnPrecisionType>,
        seed: toBigInt(opts.seed ?? 0),
        device: variant(opts.device ?? "auto", null) as ValueTypeOf<typeof NnDeviceType>,
        recompute: new Set<string>(opts.recompute ?? []),
        progress: opts.progress !== undefined ? some(toBigInt(opts.progress)) : none,
    };
}

/**
 * Fluent graph builder that emits plain {@link NetType} values.
 *
 * Auto-generates unique node names, provides sensible parameter defaults
 * (`decay: 1.0` for weights, `0.0` for biases/norms, `lr_scale: 1.0`), and
 * supports sub-module registration (`module` + `call`) and `loop` nodes.
 */
export class NetBuilder {
    private readonly inputs = new Map<string, ValueTypeOf<typeof NnInputSpecType>>();
    private readonly params = new Map<string, ValueTypeOf<typeof NnParamSpecType>>();
    private readonly modules = new Map<string, NetValue>();
    private readonly nodes: { name: string; op: OpValue }[] = [];
    private readonly usedNames = new Set<string>();
    private counter = 0;

    private fresh(hint: string, explicit?: string): string {
        if (explicit !== undefined) {
            if (this.usedNames.has(explicit)) throw new Error(`NetBuilder: duplicate name '${explicit}'`);
            this.usedNames.add(explicit);
            return explicit;
        }
        let candidate = `${hint}_${this.counter++}`;
        while (this.usedNames.has(candidate)) candidate = `${hint}_${this.counter++}`;
        this.usedNames.add(candidate);
        return candidate;
    }

    private emit(hint: string, op: OpValue, name?: string): string {
        const n = this.fresh(hint, name);
        this.nodes.push({ name: n, op });
        return n;
    }

    /** Declare a network input (`dtype` defaults to `"float"`). */
    input(name: string, rank: number | bigint, dtype: NnDTypeName = "float"): string {
        if (this.usedNames.has(name)) throw new Error(`NetBuilder: duplicate name '${name}'`);
        this.usedNames.add(name);
        this.inputs.set(name, { dtype: variant(dtype, null) as ValueTypeOf<typeof NnDTypeType>, rank: toBigInt(rank) });
        return name;
    }

    /** Declare a parameter tensor directly. */
    param(name: string, shape: readonly (number | bigint)[], opts: ParamOptions = {}): string {
        if (this.usedNames.has(name)) throw new Error(`NetBuilder: duplicate name '${name}'`);
        this.usedNames.add(name);
        this.params.set(name, paramSpec(shape, opts));
        return name;
    }

    /** Register a reusable sub-module by name. */
    module(name: string, fn: (g: NetBuilder) => Record<string, string>): this {
        this.modules.set(name, buildNet(fn));
        return this;
    }

    /** Finalise the network with its named outputs (`outputName → operand`). */
    build(outputs: Record<string, string>): NetValue {
        return {
            inputs: this.inputs,
            params: this.params,
            modules: this.modules,
            nodes: this.nodes,
            outputs: new Map(Object.entries(outputs)),
        };
    }

    // ---- Indexing and layout ------------------------------------------------

    gather(table: string, index: string, name?: string): string {
        return this.emit("gather", variant("gather", { table, index }), name);
    }

    takeAlong(x: string, index: string, axis: number | bigint, name?: string): string {
        return this.emit("take_along", variant("take_along", { x, index, axis: toBigInt(axis) }), name);
    }

    maskSelect(x: string, mask: string, name?: string): string {
        return this.emit("mask_select", variant("mask_select", { x, mask }), name);
    }

    maskIndices(mask: string, name?: string): string {
        return this.emit("mask_indices", variant("mask_indices", { mask }), name);
    }

    repeat(x: string, counts: string, name?: string): string {
        return this.emit("repeat", variant("repeat", { x, counts }), name);
    }

    range(start: number | bigint, stop: string, step: number | bigint = 1, name?: string): string {
        return this.emit("range", variant("range", { start: toBigInt(start), stop, step: toBigInt(step) }), name);
    }

    searchsorted(sorted: string, values: string, right = false, name?: string): string {
        return this.emit("searchsorted", variant("searchsorted", { sorted, values, right }), name);
    }

    embeddingBag(
        table: string, index: string, segments: string, size: string, weights?: string, name?: string,
    ): string {
        return this.emit("embedding_bag", variant("embedding_bag", {
            table, index, weights: weights !== undefined ? some(weights) : none, segments, size,
        }), name);
    }

    segmentReduce(
        x: string, segments: string, size: string, reduce: "sum" | "mean" | "max" | "min", name?: string,
    ): string {
        return this.emit("segment_reduce", variant("segment_reduce", {
            x, segments, size, reduce: variant(reduce, null) as ValueTypeOf<typeof NnReduceType>,
        }), name);
    }

    segmentSoftmax(x: string, segments: string, name?: string): string {
        return this.emit("segment_softmax", variant("segment_softmax", { x, segments }), name);
    }

    segmentLogSoftmax(x: string, segments: string, name?: string): string {
        return this.emit("segment_log_softmax", variant("segment_log_softmax", { x, segments }), name);
    }

    scatterAdd(x: string, index: string, size: string, name?: string): string {
        return this.emit("scatter_add", variant("scatter_add", { x, index, size }), name);
    }

    scatterUpdate(target: string, index: string, values: string, name?: string): string {
        return this.emit("scatter_update", variant("scatter_update", { target, index, values }), name);
    }

    concat(inputs: readonly string[], axis: number | bigint, name?: string): string {
        return this.emit("concat", variant("concat", { inputs: [...inputs], axis: toBigInt(axis) }), name);
    }

    split(x: string, axis: number | bigint, sizes: readonly (number | bigint)[], part: number | bigint, name?: string): string {
        return this.emit("split", variant("split", {
            x, axis: toBigInt(axis), sizes: sizes.map(toBigInt), part: toBigInt(part),
        }), name);
    }

    slice(x: string, axis: number | bigint, start: number | bigint, stop?: number | bigint, name?: string): string {
        return this.emit("slice", variant("slice", {
            x, axis: toBigInt(axis), start: toBigInt(start), stop: stop !== undefined ? some(toBigInt(stop)) : none,
        }), name);
    }

    pad(
        x: string, axis: number | bigint, before: number | bigint, after: number | bigint,
        mode: "zeros" | "replicate" = "zeros", name?: string,
    ): string {
        return this.emit("pad", variant("pad", {
            x, axis: toBigInt(axis), before: toBigInt(before), after: toBigInt(after),
            mode: variant(mode, null) as ValueTypeOf<typeof NnPadModeType>,
        }), name);
    }

    reshape(x: string, shape: readonly (number | bigint)[], name?: string): string {
        return this.emit("reshape", variant("reshape", { x, shape: shape.map(toBigInt) }), name);
    }

    permute(x: string, axes: readonly (number | bigint)[], name?: string): string {
        return this.emit("permute", variant("permute", { x, axes: axes.map(toBigInt) }), name);
    }

    broadcast(x: string, like: string, name?: string): string {
        return this.emit("broadcast", variant("broadcast", { x, like }), name);
    }

    where(cond: string, a: string, b: string, name?: string): string {
        return this.emit("where", variant("where", { cond, a, b }), name);
    }

    constant(value: number | bigint | boolean, dtype?: NnDTypeName, name?: string): string {
        let payload: ValueTypeOf<typeof NnConstantType>;
        if (dtype === "float64") payload = variant("float64", Number(value));
        else if (dtype === "integer" || (dtype === undefined && typeof value === "bigint")) payload = variant("integer", toBigInt(value as number | bigint));
        else if (dtype === "boolean" || (dtype === undefined && typeof value === "boolean")) payload = variant("boolean", Boolean(value));
        else payload = variant("float", Number(value));
        return this.emit("const", variant("constant", { value: payload }), name);
    }

    cast(x: string, dtype: NnDTypeName, name?: string): string {
        return this.emit("cast", variant("cast", { x, dtype: variant(dtype, null) as ValueTypeOf<typeof NnDTypeType> }), name);
    }

    shapeOf(x: string, axis: number | bigint, name?: string): string {
        return this.emit("shape", variant("shape_of", { x, axis: toBigInt(axis) }), name);
    }

    // ---- Dense (low-level ops + auto-parameterised layer helpers) -----------

    linearOp(x: string, weight: string, bias?: string, name?: string): string {
        return this.emit("linear", variant("linear", { x, weight, bias: bias !== undefined ? some(bias) : none }), name);
    }

    /** Linear layer `x·Wᵀ + b`, auto-declaring `weight` (`decay: 1.0`) and optional `bias` (`decay: 0.0`). */
    linear(x: string, inDim: number | bigint, outDim: number | bigint, opts: LinearLayerOptions = {}): string {
        const prefix = opts.name ?? `fc_${this.counter++}`;
        const wName = opts.name !== undefined ? `${opts.name}_weight` : `${prefix}_weight`;
        const w = this.param(wName, [outDim, inDim], {
            init: opts.init ?? "xavier_uniform",
            trainable: opts.trainable,
            decay: opts.decay ?? 1.0,
            lrScale: opts.lrScale,
        });
        let b: string | undefined;
        if (opts.bias ?? true) {
            const bName = opts.name !== undefined ? `${opts.name}_bias` : `${prefix}_bias`;
            b = this.param(bName, [outDim], {
                init: opts.biasInit ?? "zeros",
                trainable: opts.trainable,
                decay: opts.biasDecay ?? 0.0,
                lrScale: opts.lrScale,
            });
        }
        return this.linearOp(x, w, b, opts.name);
    }

    einsum(subscripts: string, inputs: readonly string[], name?: string): string {
        return this.emit("einsum", variant("einsum", { subscripts, inputs: [...inputs] }), name);
    }

    conv1dOp(
        x: string, weight: string,
        opts: { bias?: string | undefined; stride?: number | bigint | undefined; dilation?: number | bigint | undefined; groups?: number | bigint | undefined; name?: string | undefined } = {},
    ): string {
        return this.emit("conv1d", variant("conv1d", {
            x, weight,
            bias: opts.bias !== undefined ? some(opts.bias) : none,
            stride: toBigInt(opts.stride ?? 1),
            dilation: toBigInt(opts.dilation ?? 1),
            groups: toBigInt(opts.groups ?? 1),
        }), opts.name);
    }

    conv1d(x: string, inChannels: number | bigint, outChannels: number | bigint, kernel: number | bigint, opts: ConvLayerOptions = {}): string {
        const groups = Number(opts.groups ?? 1);
        const prefix = opts.name ?? `conv1d_${this.counter++}`;
        const w = this.param(`${prefix}_weight`, [outChannels, Number(inChannels) / groups, kernel], {
            init: opts.init ?? "kaiming_uniform", trainable: opts.trainable, decay: opts.decay ?? 1.0, lrScale: opts.lrScale,
        });
        const b = (opts.bias ?? true)
            ? this.param(`${prefix}_bias`, [outChannels], { init: "zeros", trainable: opts.trainable, decay: 0.0, lrScale: opts.lrScale })
            : undefined;
        const stride = Array.isArray(opts.stride) ? opts.stride[0] : (opts.stride ?? 1);
        const dilation = Array.isArray(opts.dilation) ? opts.dilation[0] : (opts.dilation ?? 1);
        return this.conv1dOp(x, w, { bias: b, stride, dilation, groups, name: opts.name });
    }

    conv2dOp(
        x: string, weight: string,
        opts: { bias?: string | undefined; stride?: [number | bigint, number | bigint] | undefined; dilation?: [number | bigint, number | bigint] | undefined; groups?: number | bigint | undefined; name?: string | undefined } = {},
    ): string {
        const st = opts.stride ?? [1, 1];
        const dl = opts.dilation ?? [1, 1];
        return this.emit("conv2d", variant("conv2d", {
            x, weight,
            bias: opts.bias !== undefined ? some(opts.bias) : none,
            stride: st.map(toBigInt),
            dilation: dl.map(toBigInt),
            groups: toBigInt(opts.groups ?? 1),
        }), opts.name);
    }

    conv2d(
        x: string, inChannels: number | bigint, outChannels: number | bigint,
        kernel: number | [number | bigint, number | bigint], opts: ConvLayerOptions = {},
    ): string {
        const [kh, kw] = Array.isArray(kernel) ? kernel : [kernel, kernel];
        const groups = Number(opts.groups ?? 1);
        const prefix = opts.name ?? `conv2d_${this.counter++}`;
        const w = this.param(`${prefix}_weight`, [outChannels, Number(inChannels) / groups, kh, kw], {
            init: opts.init ?? "kaiming_uniform", trainable: opts.trainable, decay: opts.decay ?? 1.0, lrScale: opts.lrScale,
        });
        const b = (opts.bias ?? true)
            ? this.param(`${prefix}_bias`, [outChannels], { init: "zeros", trainable: opts.trainable, decay: 0.0, lrScale: opts.lrScale })
            : undefined;
        const st: [number, number] = Array.isArray(opts.stride) ? opts.stride : [opts.stride ?? 1, opts.stride ?? 1];
        const dl: [number, number] = Array.isArray(opts.dilation) ? opts.dilation : [opts.dilation ?? 1, opts.dilation ?? 1];
        return this.conv2dOp(x, w, { bias: b, stride: st, dilation: dl, groups, name: opts.name });
    }

    avgPool1d(x: string, kernel: number | bigint, stride?: number | bigint, name?: string): string {
        return this.emit("avg_pool1d", variant("avg_pool1d", {
            x, kernel: toBigInt(kernel), stride: toBigInt(stride ?? kernel),
        }), name);
    }

    maxPool1d(x: string, kernel: number | bigint, stride?: number | bigint, name?: string): string {
        return this.emit("max_pool1d", variant("max_pool1d", {
            x, kernel: toBigInt(kernel), stride: toBigInt(stride ?? kernel),
        }), name);
    }

    maxPool2d(
        x: string, kernel: number | [number | bigint, number | bigint],
        stride?: number | [number | bigint, number | bigint], name?: string,
    ): string {
        const kn = Array.isArray(kernel) ? kernel : [kernel, kernel];
        const st = stride === undefined ? kn : (Array.isArray(stride) ? stride : [stride, stride]);
        return this.emit("max_pool2d", variant("max_pool2d", {
            x, kernel: kn.map(toBigInt), stride: st.map(toBigInt),
        }), name);
    }

    upsampleNearest(x: string, scale: number | bigint, name?: string): string {
        return this.emit("upsample_nearest", variant("upsample_nearest", { x, scale: toBigInt(scale) }), name);
    }

    upsampleLinear(x: string, scale: number | bigint, name?: string): string {
        return this.emit("upsample_linear", variant("upsample_linear", { x, scale: toBigInt(scale) }), name);
    }

    layerNormOp(x: string, opts: { weight?: string | undefined; bias?: string | undefined; eps?: number | undefined; name?: string | undefined } = {}): string {
        return this.emit("layer_norm", variant("layer_norm", {
            x,
            weight: opts.weight !== undefined ? some(opts.weight) : none,
            bias: opts.bias !== undefined ? some(opts.bias) : none,
            eps: opts.eps ?? 1e-5,
        }), opts.name);
    }

    layerNorm(x: string, dim: number | bigint, opts: NormLayerOptions = {}): string {
        const prefix = opts.name ?? `ln_${this.counter++}`;
        const affine = opts.affine ?? true;
        const w = affine ? this.param(`${prefix}_weight`, [dim], { init: "ones", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale }) : undefined;
        const b = affine ? this.param(`${prefix}_bias`, [dim], { init: "zeros", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale }) : undefined;
        return this.layerNormOp(x, { weight: w, bias: b, eps: opts.eps, name: opts.name });
    }

    rmsNormOp(x: string, opts: { weight?: string | undefined; eps?: number | undefined; name?: string | undefined } = {}): string {
        return this.emit("rms_norm", variant("rms_norm", {
            x,
            weight: opts.weight !== undefined ? some(opts.weight) : none,
            eps: opts.eps ?? 1e-6,
        }), opts.name);
    }

    rmsNorm(x: string, dim: number | bigint, opts: NormLayerOptions = {}): string {
        const prefix = opts.name ?? `rmsn_${this.counter++}`;
        const w = (opts.affine ?? true)
            ? this.param(`${prefix}_weight`, [dim], { init: "ones", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale })
            : undefined;
        return this.rmsNormOp(x, { weight: w, eps: opts.eps, name: opts.name });
    }

    groupNormOp(x: string, groups: number | bigint, opts: { weight?: string | undefined; bias?: string | undefined; eps?: number | undefined; name?: string | undefined } = {}): string {
        return this.emit("group_norm", variant("group_norm", {
            x,
            groups: toBigInt(groups),
            weight: opts.weight !== undefined ? some(opts.weight) : none,
            bias: opts.bias !== undefined ? some(opts.bias) : none,
            eps: opts.eps ?? 1e-5,
        }), opts.name);
    }

    groupNorm(x: string, groups: number | bigint, channels: number | bigint, opts: NormLayerOptions = {}): string {
        const prefix = opts.name ?? `gn_${this.counter++}`;
        const affine = opts.affine ?? true;
        const w = affine ? this.param(`${prefix}_weight`, [channels], { init: "ones", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale }) : undefined;
        const b = affine ? this.param(`${prefix}_bias`, [channels], { init: "zeros", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale }) : undefined;
        return this.groupNormOp(x, groups, { weight: w, bias: b, eps: opts.eps, name: opts.name });
    }

    // ---- Element-wise -------------------------------------------------------

    add(a: string, b: string, name?: string): string { return this.emit("add", variant("add", { a, b }), name); }
    sub(a: string, b: string, name?: string): string { return this.emit("sub", variant("sub", { a, b }), name); }
    mul(a: string, b: string, name?: string): string { return this.emit("mul", variant("mul", { a, b }), name); }
    div(a: string, b: string, name?: string): string { return this.emit("div", variant("div", { a, b }), name); }
    floorDiv(a: string, b: string, name?: string): string { return this.emit("floor_div", variant("floor_div", { a, b }), name); }
    pow(a: string, b: string, name?: string): string { return this.emit("pow", variant("pow", { a, b }), name); }
    remainder(a: string, b: string, name?: string): string { return this.emit("remainder", variant("remainder", { a, b }), name); }
    maximum(a: string, b: string, name?: string): string { return this.emit("maximum", variant("maximum", { a, b }), name); }
    minimum(a: string, b: string, name?: string): string { return this.emit("minimum", variant("minimum", { a, b }), name); }

    neg(x: string, name?: string): string { return this.emit("neg", variant("neg", { x }), name); }
    abs(x: string, name?: string): string { return this.emit("abs", variant("abs", { x }), name); }
    floor(x: string, name?: string): string { return this.emit("floor", variant("floor", { x }), name); }
    ceil(x: string, name?: string): string { return this.emit("ceil", variant("ceil", { x }), name); }
    round(x: string, name?: string): string { return this.emit("round", variant("round", { x }), name); }
    exp(x: string, name?: string): string { return this.emit("exp", variant("exp", { x }), name); }
    expm1(x: string, name?: string): string { return this.emit("expm1", variant("expm1", { x }), name); }
    log(x: string, name?: string): string { return this.emit("log", variant("log", { x }), name); }
    log1p(x: string, name?: string): string { return this.emit("log1p", variant("log1p", { x }), name); }
    sqrt(x: string, name?: string): string { return this.emit("sqrt", variant("sqrt", { x }), name); }
    erf(x: string, name?: string): string { return this.emit("erf", variant("erf", { x }), name); }
    lgamma(x: string, name?: string): string { return this.emit("lgamma", variant("lgamma", { x }), name); }
    softplus(x: string, name?: string): string { return this.emit("softplus", variant("softplus", { x }), name); }
    sigmoid(x: string, name?: string): string { return this.emit("sigmoid", variant("sigmoid", { x }), name); }
    tanh(x: string, name?: string): string { return this.emit("tanh", variant("tanh", { x }), name); }
    relu(x: string, name?: string): string { return this.emit("relu", variant("relu", { x }), name); }
    silu(x: string, name?: string): string { return this.emit("silu", variant("silu", { x }), name); }
    sin(x: string, name?: string): string { return this.emit("sin", variant("sin", { x }), name); }
    cos(x: string, name?: string): string { return this.emit("cos", variant("cos", { x }), name); }
    isNan(x: string, name?: string): string { return this.emit("is_nan", variant("is_nan", { x }), name); }
    isFinite(x: string, name?: string): string { return this.emit("is_finite", variant("is_finite", { x }), name); }
    normalCdf(x: string, name?: string): string { return this.emit("normal_cdf", variant("normal_cdf", { x }), name); }
    logNormalCdf(x: string, name?: string): string { return this.emit("log_normal_cdf", variant("log_normal_cdf", { x }), name); }
    normalQuantile(x: string, name?: string): string { return this.emit("normal_quantile", variant("normal_quantile", { x }), name); }
    log1mexp(x: string, name?: string): string { return this.emit("log1mexp", variant("log1mexp", { x }), name); }

    gelu(x: string, approximate: "exact" | "tanh" = "exact", name?: string): string {
        return this.emit("gelu", variant("gelu", { x, approximate: variant(approximate, null) as ValueTypeOf<typeof NnGeluType> }), name);
    }

    clamp(x: string, min?: number, max?: number, name?: string): string {
        return this.emit("clamp", variant("clamp", {
            x, min: min !== undefined ? some(min) : none, max: max !== undefined ? some(max) : none,
        }), name);
    }

    nanToNum(x: string, opts: { nan?: number | undefined; posinf?: number | undefined; neginf?: number | undefined } = {}, name?: string): string {
        return this.emit("nan_to_num", variant("nan_to_num", {
            x, nan: opts.nan ?? 0.0, posinf: opts.posinf ?? 0.0, neginf: opts.neginf ?? 0.0,
        }), name);
    }

    eq(a: string, b: string, name?: string): string { return this.emit("eq", variant("eq", { a, b }), name); }
    ne(a: string, b: string, name?: string): string { return this.emit("ne", variant("ne", { a, b }), name); }
    lt(a: string, b: string, name?: string): string { return this.emit("lt", variant("lt", { a, b }), name); }
    le(a: string, b: string, name?: string): string { return this.emit("le", variant("le", { a, b }), name); }
    gt(a: string, b: string, name?: string): string { return this.emit("gt", variant("gt", { a, b }), name); }
    ge(a: string, b: string, name?: string): string { return this.emit("ge", variant("ge", { a, b }), name); }
    logicalNot(x: string, name?: string): string { return this.emit("logical_not", variant("logical_not", { x }), name); }
    logicalAnd(a: string, b: string, name?: string): string { return this.emit("logical_and", variant("logical_and", { a, b }), name); }
    logicalOr(a: string, b: string, name?: string): string { return this.emit("logical_or", variant("logical_or", { a, b }), name); }

    // ---- Along an axis ------------------------------------------------------

    sum(x: string, axis: number | bigint, name?: string): string { return this.emit("sum", variant("sum", { x, axis: toBigInt(axis) }), name); }
    mean(x: string, axis: number | bigint, name?: string): string { return this.emit("mean", variant("mean", { x, axis: toBigInt(axis) }), name); }
    max(x: string, axis: number | bigint, name?: string): string { return this.emit("max", variant("max", { x, axis: toBigInt(axis) }), name); }
    min(x: string, axis: number | bigint, name?: string): string { return this.emit("min", variant("min", { x, axis: toBigInt(axis) }), name); }
    logsumexp(x: string, axis: number | bigint, name?: string): string { return this.emit("logsumexp", variant("logsumexp", { x, axis: toBigInt(axis) }), name); }
    softmax(x: string, axis: number | bigint, name?: string): string { return this.emit("softmax", variant("softmax", { x, axis: toBigInt(axis) }), name); }
    logSoftmax(x: string, axis: number | bigint, name?: string): string { return this.emit("log_softmax", variant("log_softmax", { x, axis: toBigInt(axis) }), name); }
    cumsum(x: string, axis: number | bigint, name?: string): string { return this.emit("cumsum", variant("cumsum", { x, axis: toBigInt(axis) }), name); }
    cummax(x: string, axis: number | bigint, name?: string): string { return this.emit("cummax", variant("cummax", { x, axis: toBigInt(axis) }), name); }
    cummin(x: string, axis: number | bigint, name?: string): string { return this.emit("cummin", variant("cummin", { x, axis: toBigInt(axis) }), name); }
    argmax(x: string, axis: number | bigint, name?: string): string { return this.emit("argmax", variant("argmax", { x, axis: toBigInt(axis) }), name); }
    argmin(x: string, axis: number | bigint, name?: string): string { return this.emit("argmin", variant("argmin", { x, axis: toBigInt(axis) }), name); }

    argsort(x: string, axis: number | bigint, descending = false, name?: string): string {
        return this.emit("argsort", variant("argsort", { x, axis: toBigInt(axis), descending }), name);
    }

    // ---- Attention ----------------------------------------------------------

    attention(q: string, k: string, v: string, heads: number | bigint, opts: AttentionOptions = {}): string {
        return this.emit("attn", variant("attention", {
            q, k, v,
            heads: toBigInt(heads),
            mask: encodeMask(opts.mask ?? "none"),
            bias: opts.bias !== undefined ? some(opts.bias) : none,
            scale: opts.scale !== undefined ? some(opts.scale) : none,
            dropout: encodeAttentionDropout(opts.dropout ?? "none"),
        }), opts.name);
    }

    rotary(
        x: string, positions: string, heads: number | bigint,
        opts: { base?: number | undefined; convention?: "halves" | "interleaved" | undefined; name?: string | undefined } = {},
    ): string {
        return this.emit("rotary", variant("rotary", {
            x, positions,
            heads: toBigInt(heads),
            base: opts.base ?? 10000.0,
            convention: variant(opts.convention ?? "halves", null) as ValueTypeOf<typeof NnRotaryType>,
        }), opts.name);
    }

    // ---- Training and noise -------------------------------------------------

    dropout(x: string, p: number, name?: string): string {
        return this.emit("dropout", variant("dropout", { x, p }), name);
    }

    stopGradient(x: string, name?: string): string {
        return this.emit("stop_grad", variant("stop_gradient", { x }), name);
    }

    randomNormal(like: string, opts: { keys?: string | undefined; dtype?: "float" | "float64" | undefined; name?: string | undefined } = {}): string {
        return this.emit("randn", variant("random_normal", {
            like,
            keys: opts.keys !== undefined ? some(opts.keys) : none,
            dtype: opts.dtype !== undefined ? some(variant(opts.dtype, null) as ValueTypeOf<typeof NnDTypeType>) : none,
        }), opts.name);
    }

    randomUniform(like: string, opts: { keys?: string | undefined; dtype?: "float" | "float64" | undefined; name?: string | undefined } = {}): string {
        return this.emit("randu", variant("random_uniform", {
            like,
            keys: opts.keys !== undefined ? some(opts.keys) : none,
            dtype: opts.dtype !== undefined ? some(variant(opts.dtype, null) as ValueTypeOf<typeof NnDTypeType>) : none,
        }), opts.name);
    }

    // ---- Structure ----------------------------------------------------------

    call(
        module: string, prefix: string, inputs: Record<string, string>, opts: CallOptions = {},
    ): MultiOutputHandle {
        const nodeName = this.emit("call", variant("call", {
            module,
            prefix,
            inputs: new Map(Object.entries(inputs)),
            training: opts.training !== undefined ? some(opts.training) : none,
            precision: opts.precision !== undefined ? some(variant(opts.precision, null) as ValueTypeOf<typeof NnPrecisionType>) : none,
        }), opts.name);
        return { name: nodeName, out: (outputName: string) => `${nodeName}.${outputName}` };
    }

    loop(opts: {
        body: (g: NetBuilder) => Record<string, string>;
        carried: Record<string, string>;
        inputs?: Record<string, string> | undefined;
        step?: string | undefined;
        steps: number | bigint | { until: string; max: number | bigint };
        name?: string | undefined;
    }): MultiOutputHandle {
        const stepsVal: ValueTypeOf<typeof NnStepsType> =
            typeof opts.steps === "object"
                ? variant("until", { output: opts.steps.until, max: toBigInt(opts.steps.max) })
                : variant("fixed", toBigInt(opts.steps));
        const nodeName = this.emit("loop", variant("loop", {
            body: buildNet(opts.body),
            carried: new Map(Object.entries(opts.carried)),
            inputs: new Map(Object.entries(opts.inputs ?? {})),
            step: opts.step !== undefined ? some(opts.step) : none,
            steps: stepsVal,
        }), opts.name);
        return { name: nodeName, out: (outputName: string) => `${nodeName}.${outputName}` };
    }
}

/** Build a {@link NetType} value using a {@link NetBuilder} callback. */
export function buildNet(fn: (g: NetBuilder) => Record<string, string>): NetValue {
    const g = new NetBuilder();
    const outputs = fn(g);
    return g.build(outputs);
}
