/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Strictly East-only fluent builder for {@link NetType}, {@link NnTrainConfigType},
 * {@link NnRunConfigType}, and {@link NnValueType} pack/unwrap helpers.
 *
 * Every method emits pure East IR inside an `East.function` body (zero JS-side
 * graph containers or host coercions on expressions), so networks whose
 * topology, dimensions, layer counts, or configs depend on runtime inputs
 * compile and run natively on both `east-py` and `east-c` (`east-c-datascience`).
 *
 * @module
 */

import {
    ArrayType,
    BooleanType,
    DictType,
    East,
    Expr,
    FloatType,
    IntegerType,
    MatrixType,
    OptionType,
    SetType,
    StringType,
    VectorType,
    isSubtype,
    isTypeEqual,
    none,
    printType,
    type ArrayExpr,
    type BlockBuilder,
    type BooleanExpr,
    type DictExpr,
    type EastType,
    type ExprType,
    type FloatExpr,
    type IntegerExpr,
    type SetExpr,
    type StringExpr,
} from "@elaraai/east";
import {
    BooleanTensorType,
    IntegerTensorType,
    NetType,
    NnAttentionDropoutType,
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
    NnValidationType,
    NnValueType,
    TensorType,
} from "./types.js";

// ============================================================================
// Input types (accept literals/shorthands OR already-typed East expressions)
// ============================================================================

/** Element type name accepted by {@link NetBuilder}. */
export type NnDTypeName = "float" | "float64" | "integer" | "boolean";

/** Precision name accepted by {@link runConfig}, {@link trainConfig}, and `call`. */
export type NnPrecisionName = "f32" | "bf16";

/** Device name accepted by {@link runConfig} and {@link trainConfig}. */
export type NnDeviceName = "cpu" | "cuda" | "auto";

/** String literal, East `StringExpr`, or {@link TensorRef}. */
export type StrInput = TensorRef | Expr<typeof StringType> | string;

/** Integer literal (`bigint` or `number`) or East `IntegerExpr`. */
export type IntInput = Expr<typeof IntegerType> | bigint | number;

/** Float literal or East `FloatExpr`. */
export type FloatInput = Expr<typeof FloatType> | number;

/** Boolean literal or East `BooleanExpr`. */
export type BoolInput = Expr<typeof BooleanType> | boolean;

/** Static sequence of integer inputs or dynamic East `ArrayExpr<IntegerType>`. */
export type IntArrayInput = Expr<ArrayType<typeof IntegerType>> | readonly IntInput[];

/** Static sequence of tensor refs / strings or dynamic East `ArrayExpr<StringType>`. */
export type StrArrayInput = Expr<ArrayType<typeof StringType>> | readonly StrInput[];

/** Static iterable of strings or dynamic East `SetExpr<StringType>` / `ArrayExpr<StringType>`. */
export type StrSetInput = Expr<SetType<typeof StringType>> | Expr<ArrayType<typeof StringType>> | Iterable<StrInput>;

/** Static record of operand bindings or dynamic East `DictExpr<StringType, StringType>`. */
export type RefDictInput = Expr<DictType<typeof StringType, typeof StringType>> | Readonly<Record<string, StrInput>>;

/** Optional input accepting `undefined`, a raw value/expression, or an already-typed `OptionType<T>` expression. */
export type OptInput<T extends EastType, Raw> = Expr<OptionType<T>> | Raw | undefined;

/** Parameter initialiser shorthand or already-typed {@link NnInitType} expression. */
export type NnInitSpec =
    | Expr<typeof NnInitType>
    | "zeros"
    | "ones"
    | "xavier_uniform"
    | "xavier_normal"
    | "kaiming_uniform"
    | "kaiming_normal"
    | { constant: FloatInput }
    | { normal: FloatInput }
    | { uniform: FloatInput }
    | { trunc_normal: FloatInput }
    | { orthogonal: FloatInput };

/** Attention mask shorthand or already-typed {@link NnMaskType} expression. */
export type NnMaskSpec =
    | Expr<typeof NnMaskType>
    | "none"
    | "causal"
    | { segments: { ids: StrInput; causal?: BoolInput | undefined } }
    | { key_sets: { ptr: StrInput; keys: StrInput } };

/** Attention dropout shorthand or already-typed {@link NnAttentionDropoutType} expression. */
export type NnAttentionDropoutSpec =
    | Expr<typeof NnAttentionDropoutType>
    | "none"
    | { fused: FloatInput }
    | { deterministic: FloatInput };

/** Schedule shorthand or already-typed {@link NnScheduleType} expression. */
export type NnScheduleSpec =
    | Expr<typeof NnScheduleType>
    | "constant"
    | { warmup_cosine: { warmupSteps: IntInput; minLr?: FloatInput | undefined; unit?: "step" | "epoch" | Expr<typeof NnScheduleUnitType> | undefined } }
    | { warmup_linear: { warmupSteps: IntInput; unit?: "step" | "epoch" | Expr<typeof NnScheduleUnitType> | undefined } }
    | { reduce_on_plateau: { factor: FloatInput; patience: IntInput; minLr?: FloatInput | undefined; threshold?: FloatInput | undefined } };

/** Validation target shorthand or already-typed {@link NnValidationType} expression. */
export type NnValidationSpec =
    | Expr<typeof NnValidationType>
    | StrInput
    | { value: StrInput; weight?: OptInput<typeof StringType, StrInput> };

/** EMA configuration shorthand or already-typed {@link NnEmaType} expression. */
export type NnEmaSpec =
    | Expr<typeof NnEmaType>
    | { decay: FloatInput; warmup?: BoolInput | undefined };

/** Loop step count shorthand or already-typed {@link NnStepsType} expression. */
export type NnStepsSpec =
    | Expr<typeof NnStepsType>
    | IntInput
    | { until: StrInput; max: IntInput };

/** Options for constructing a {@link NetBuilder}. */
export interface NetBuilderOptions {
    /** Separator joining layer prefix and parameter suffix (`"."` by default for PyTorch compatibility). */
    sep?: string | undefined;
}

/** Options for {@link NetBuilder.param} and {@link paramSpec}. */
export interface ParamOptions {
    init?: NnInitSpec | undefined;
    trainable?: BoolInput | undefined;
    decay?: FloatInput | undefined;
    lrScale?: FloatInput | undefined;
}

/** Options for {@link NetBuilder.linear}. */
export interface LinearLayerOptions {
    name?: StrInput | undefined;
    bias?: BoolInput | undefined;
    init?: NnInitSpec | undefined;
    biasInit?: NnInitSpec | undefined;
    trainable?: BoolInput | undefined;
    decay?: FloatInput | undefined;
    biasDecay?: FloatInput | undefined;
    lrScale?: FloatInput | undefined;
}

/** Options for {@link NetBuilder.layerNorm}, {@link NetBuilder.rmsNorm}, and {@link NetBuilder.groupNorm}. */
export interface NormLayerOptions {
    name?: StrInput | undefined;
    affine?: BoolInput | undefined;
    eps?: FloatInput | undefined;
    trainable?: BoolInput | undefined;
    decay?: FloatInput | undefined;
    lrScale?: FloatInput | undefined;
}

/** Options for {@link NetBuilder.conv1d} and {@link NetBuilder.conv2d}. */
export interface ConvLayerOptions {
    name?: StrInput | undefined;
    bias?: BoolInput | undefined;
    stride?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>> | undefined;
    dilation?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>> | undefined;
    groups?: IntInput | undefined;
    init?: NnInitSpec | undefined;
    biasInit?: NnInitSpec | undefined;
    trainable?: BoolInput | undefined;
    decay?: FloatInput | undefined;
    biasDecay?: FloatInput | undefined;
    lrScale?: FloatInput | undefined;
}

/** Options for {@link NetBuilder.embedding}. */
export interface EmbeddingLayerOptions {
    name?: StrInput | undefined;
    init?: NnInitSpec | undefined;
    trainable?: BoolInput | undefined;
    decay?: FloatInput | undefined;
    lrScale?: FloatInput | undefined;
}

/** Options for {@link NetBuilder.attention}. */
export interface AttentionOptions {
    name?: StrInput | undefined;
    mask?: NnMaskSpec | undefined;
    bias?: OptInput<typeof StringType, StrInput>;
    scale?: OptInput<typeof FloatType, FloatInput>;
    dropout?: NnAttentionDropoutSpec | undefined;
}

/** Options for {@link NetBuilder.call}. */
export interface CallOptions {
    /** Weight prefix for the sub-module's parameters (defaults to `""`, resolving top-level names with no leading dot). */
    prefix?: StrInput | undefined;
    name?: StrInput | undefined;
    training?: OptInput<typeof BooleanType, BoolInput>;
    precision?: OptInput<typeof NnPrecisionType, NnPrecisionName | Expr<typeof NnPrecisionType>>;
}

/** Options for {@link runConfig}. */
export interface RunConfigOptions {
    device?: NnDeviceName | Expr<typeof NnDeviceType> | undefined;
    seed?: IntInput | undefined;
    training?: BoolInput | undefined;
    precision?: NnPrecisionName | Expr<typeof NnPrecisionType> | undefined;
}

/** Options for {@link trainConfig}. */
export interface TrainConfigOptions {
    loss: StrInput;
    lossWeight?: OptInput<typeof StringType, StrInput>;
    validation?: OptInput<typeof NnValidationType, NnValidationSpec>;
    metrics?: Expr<DictType<typeof StringType, typeof NnValidationType>> | Readonly<Record<string, NnValidationSpec>> | undefined;
    optimizer?: Expr<typeof NnOptimizerType> | undefined;
    lr?: FloatInput | undefined;
    beta1?: FloatInput | undefined;
    beta2?: FloatInput | undefined;
    eps?: FloatInput | undefined;
    weightDecay?: FloatInput | undefined;
    schedule?: NnScheduleSpec | undefined;
    clipNorm?: OptInput<typeof FloatType, FloatInput>;
    ema?: OptInput<typeof NnEmaType, NnEmaSpec>;
    shuffle?: BoolInput | undefined;
    epochs?: IntInput | undefined;
    patience?: OptInput<typeof IntegerType, IntInput>;
    select?: "best" | "last" | Expr<typeof NnSelectType> | undefined;
    gradAccumSteps?: IntInput | undefined;
    precision?: NnPrecisionName | Expr<typeof NnPrecisionType> | undefined;
    seed?: IntInput | undefined;
    device?: NnDeviceName | Expr<typeof NnDeviceType> | undefined;
    recompute?: StrSetInput | undefined;
    progress?: OptInput<typeof IntegerType, IntInput>;
}

/**
 * Sub-network callback receiving the East block builder first, then the fresh sub-builder.
 *
 * {@link buildNet} hands its callback the block it was given, at that block's
 * own type (`Ret`, what its function returns). A module's or a loop's body is
 * handed the builder's block, whose return type the builder does not keep.
 */
export type NetBuildCallback<Ret = EastType> = (
    $: BlockBuilder<Ret>,
    g: NetBuilder,
) => RefDictInput | Expr<typeof NetType>;

// ============================================================================
// Pure East IR conversion helpers (never coerce expressions in JS)
// ============================================================================

function exprType(e: Expr): EastType {
    return Expr.type(e);
}

/**
 * A caller's block as the builder holds it: without the type its function
 * returns. East's `BlockBuilder<Ret>` is invariant in `Ret` (a branch's block
 * is typed by it), so no one type takes every block. The builder declares,
 * assigns, branches and emits into the block it is given and never returns
 * from it, so what the function returns is nothing it reads: every entry that
 * takes a caller's block takes it at its own type and holds it through this.
 */
function blockOf<Ret>($: BlockBuilder<Ret>): BlockBuilder<EastType> {
    return $ as unknown as BlockBuilder<EastType>;
}

// The type a helper is asked for is known where it is called, not inside it:
// each of these is declared over that type and written over any East type,
// whose expression TypeScript can follow.
function widenExpr<T extends EastType>(e: Expr, target: T): ExprType<T>;
function widenExpr(e: Expr, target: EastType): Expr {
    const src = exprType(e);
    if (isTypeEqual(src, target)) return e;
    if (!isSubtype(src, target)) {
        throw new Error(`Expected East expression of type ${printType(target)}, got ${printType(src)}`);
    }
    return East.as(e, target);
}

/** `none`, as an expression of an Option type. */
function noneOf<T extends EastType>(inner: T): ExprType<OptionType<T>>;
function noneOf(inner: EastType): Expr {
    return East.value(none, OptionType(inner));
}

function asInt(v: IntInput): IntegerExpr {
    if (v instanceof Expr) return widenExpr(v, IntegerType) as IntegerExpr;
    if (typeof v === "bigint") return East.value(v, IntegerType) as IntegerExpr;
    if (typeof v === "number") return East.value(BigInt(Math.trunc(v)), IntegerType) as IntegerExpr;
    throw new TypeError(`Expected Integer expression, bigint, or number`);
}

function asFloat(v: FloatInput): FloatExpr {
    if (v instanceof Expr) return widenExpr(v, FloatType) as FloatExpr;
    if (typeof v === "number") return East.value(v, FloatType) as FloatExpr;
    throw new TypeError(`Expected Float expression or number`);
}

function asFloatOrFromInt(v: FloatInput | IntInput): FloatExpr {
    if (v instanceof Expr) {
        const t = exprType(v);
        if (t.type === "Float") return v as FloatExpr;
        if (t.type === "Integer") return (v as IntegerExpr).toFloat();
        throw new Error(`Expected Float or Integer expression, got ${printType(t)}`);
    }
    if (typeof v === "bigint") return East.value(Number(v), FloatType) as FloatExpr;
    return East.value(v, FloatType) as FloatExpr;
}

function asBool(v: BoolInput): BooleanExpr {
    if (v instanceof Expr) return widenExpr(v, BooleanType) as BooleanExpr;
    return East.value(v, BooleanType) as BooleanExpr;
}

function asStr(v: StrInput): StringExpr {
    if (v instanceof TensorRef) return v.name;
    if (v instanceof Expr) return widenExpr(v, StringType) as StringExpr;
    return East.value(v, StringType) as StringExpr;
}

function refName(x: StrInput): StringExpr {
    return asStr(x);
}

function asIntArray(v: IntArrayInput): ArrayExpr<typeof IntegerType> {
    const target = ArrayType(IntegerType);
    if (v instanceof Expr) return widenExpr(v, target) as ArrayExpr<typeof IntegerType>;
    return East.value(v.map(asInt), target) as ArrayExpr<typeof IntegerType>;
}

function asStrArray(v: StrArrayInput): ArrayExpr<typeof StringType> {
    const target = ArrayType(StringType);
    if (v instanceof Expr) return widenExpr(v, target) as ArrayExpr<typeof StringType>;
    return East.value(v.map(refName), target) as ArrayExpr<typeof StringType>;
}

function asStrSet(v: StrSetInput): SetExpr<typeof StringType> {
    const setTarget = SetType(StringType);
    if (v instanceof Expr) {
        const t = exprType(v);
        if (isTypeEqual(t, setTarget)) return v as SetExpr<typeof StringType>;
        if (isTypeEqual(t, ArrayType(StringType))) return (v as ArrayExpr<typeof StringType>).toSet();
        throw new Error(`Expected Set<String> or Array<String> expression, got ${printType(t)}`);
    }
    const items = Array.from(v, asStr);
    return East.value(new Set(items), setTarget) as SetExpr<typeof StringType>;
}

function asRefDict(v: RefDictInput): DictExpr<typeof StringType, typeof StringType> {
    const target = DictType(StringType, StringType);
    if (v instanceof Expr) return widenExpr(v, target) as DictExpr<typeof StringType, typeof StringType>;
    const entries: [StringExpr, StringExpr][] = Object.entries(v).map(([k, val]) => [East.value(k, StringType) as StringExpr, refName(val)]);
    return East.value(new Map(entries), target) as DictExpr<typeof StringType, typeof StringType>;
}

function asEnum<T extends EastType>(v: string | Expr, typ: T): ExprType<T> {
    if (v instanceof Expr) return widenExpr(v, typ);
    return East.inCase(typ, v, null);
}

function asOption<T extends EastType, Raw>(
    v: OptInput<T, Raw>,
    innerTyp: T,
    convert: (raw: Raw) => Expr,
): ExprType<OptionType<T>> {
    const optTyp = OptionType(innerTyp);
    if (v === undefined) return noneOf(innerTyp);
    if (v instanceof Expr) {
        if (isSubtype(exprType(v), optTyp)) return widenExpr(v, optTyp);
        return East.inCase(optTyp, "some", convert(v as unknown as Raw));
    }
    return East.inCase(optTyp, "some", convert(v as Raw));
}

function asInit(init: NnInitSpec): ExprType<typeof NnInitType> {
    if (init instanceof Expr) return widenExpr(init, NnInitType);
    if (typeof init === "string") return East.inCase(NnInitType, init, null);
    if ("constant" in init) return East.inCase(NnInitType, "constant", asFloat(init.constant));
    if ("normal" in init) return East.inCase(NnInitType, "normal", asFloat(init.normal));
    if ("uniform" in init) return East.inCase(NnInitType, "uniform", asFloat(init.uniform));
    if ("trunc_normal" in init) return East.inCase(NnInitType, "trunc_normal", asFloat(init.trunc_normal));
    return East.inCase(NnInitType, "orthogonal", asFloat(init.orthogonal));
}

function asMask(mask: NnMaskSpec): ExprType<typeof NnMaskType> {
    if (mask instanceof Expr) return widenExpr(mask, NnMaskType);
    if (typeof mask === "string") return East.inCase(NnMaskType, mask, null);
    if ("segments" in mask) {
        return East.inCase(NnMaskType, "segments", {
            ids: refName(mask.segments.ids),
            causal: asBool(mask.segments.causal ?? false),
        });
    }
    return East.inCase(NnMaskType, "key_sets", {
        ptr: refName(mask.key_sets.ptr),
        keys: refName(mask.key_sets.keys),
    });
}

function asAttentionDropout(drop: NnAttentionDropoutSpec): ExprType<typeof NnAttentionDropoutType> {
    if (drop instanceof Expr) return widenExpr(drop, NnAttentionDropoutType);
    if (drop === "none") return East.inCase(NnAttentionDropoutType, "none", null);
    if ("fused" in drop) return East.inCase(NnAttentionDropoutType, "fused", asFloat(drop.fused));
    return East.inCase(NnAttentionDropoutType, "deterministic", asFloat(drop.deterministic));
}

function asValidation(spec: NnValidationSpec): ExprType<typeof NnValidationType> {
    if (spec instanceof Expr) {
        if (isSubtype(exprType(spec), NnValidationType)) return widenExpr(spec, NnValidationType);
        return East.struct(NnValidationType, {
            value: widenExpr(spec, StringType),
            weight: East.value(none, OptionType(StringType)),
        });
    }
    if (typeof spec === "string" || spec instanceof TensorRef) {
        return East.struct(NnValidationType, {
            value: refName(spec),
            weight: East.value(none, OptionType(StringType)),
        });
    }
    return East.struct(NnValidationType, {
        value: refName(spec.value),
        weight: asOption(spec.weight, StringType, refName),
    });
}

function asSchedule(spec: NnScheduleSpec): ExprType<typeof NnScheduleType> {
    if (spec instanceof Expr) return widenExpr(spec, NnScheduleType);
    if (spec === "constant") return East.inCase(NnScheduleType, "constant", null);
    if ("warmup_cosine" in spec) {
        return East.inCase(NnScheduleType, "warmup_cosine", {
            warmup_steps: asInt(spec.warmup_cosine.warmupSteps),
            min_lr: asFloat(spec.warmup_cosine.minLr ?? 0.0),
            unit: asEnum(spec.warmup_cosine.unit ?? "step", NnScheduleUnitType),
        });
    }
    if ("warmup_linear" in spec) {
        return East.inCase(NnScheduleType, "warmup_linear", {
            warmup_steps: asInt(spec.warmup_linear.warmupSteps),
            unit: asEnum(spec.warmup_linear.unit ?? "step", NnScheduleUnitType),
        });
    }
    return East.inCase(NnScheduleType, "reduce_on_plateau", {
        factor: asFloat(spec.reduce_on_plateau.factor),
        patience: asInt(spec.reduce_on_plateau.patience),
        min_lr: asFloat(spec.reduce_on_plateau.minLr ?? 0.0),
        threshold: asFloat(spec.reduce_on_plateau.threshold ?? 0.0),
    });
}

function asEmaStruct(spec: NnEmaSpec): ExprType<typeof NnEmaType> {
    if (spec instanceof Expr) return widenExpr(spec, NnEmaType);
    return East.struct(NnEmaType, {
        decay: asFloat(spec.decay),
        warmup: asBool(spec.warmup ?? false),
    });
}

function asSteps(spec: NnStepsSpec): ExprType<typeof NnStepsType> {
    if (spec instanceof Expr) {
        if (isSubtype(exprType(spec), NnStepsType)) return widenExpr(spec, NnStepsType);
        return East.inCase(NnStepsType, "fixed", widenExpr(spec, IntegerType));
    }
    if (typeof spec === "object" && spec !== null && "until" in spec) {
        return East.inCase(NnStepsType, "until", {
            output: asStr(spec.until),
            max: asInt(spec.max),
        });
    }
    return East.inCase(NnStepsType, "fixed", asInt(spec));
}

function asIntPair(
    v: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>,
    $: BlockBuilder<EastType>,
): ArrayExpr<typeof IntegerType> {
    const target = ArrayType(IntegerType);
    if (v instanceof Expr) {
        if (isTypeEqual(exprType(v), target)) return v as ArrayExpr<typeof IntegerType>;
        const s = $.const(widenExpr(v, IntegerType), IntegerType);
        return East.value([s, s], target) as ArrayExpr<typeof IntegerType>;
    }
    if (Array.isArray(v)) {
        return East.value([asInt(v[0]), asInt(v[1])], target) as ArrayExpr<typeof IntegerType>;
    }
    const scalar = asInt(v as IntInput);
    return East.value([scalar, scalar], target) as ArrayExpr<typeof IntegerType>;
}

// ============================================================================
// Pure East config builders (NnParamSpecType, NnRunConfigType, NnTrainConfigType)
// ============================================================================

const _paramSpecDynamic = East.function(
    [ArrayType(IntegerType), OptionType(NnInitType), BooleanType, OptionType(FloatType), FloatType],
    NnParamSpecType,
    ($, shape, initOpt, trainable, decayOpt, lrScale) => {
        const isMatrix = $.const(East.greaterEqual(shape.size(), 2n));
        const init = initOpt.match({
            some: (_$, v) => v,
            none: () => isMatrix.ifElse(
                () => East.inCase(NnInitType, "xavier_uniform", null),
                () => East.inCase(NnInitType, "zeros", null),
            ),
        });
        const decay = decayOpt.match({
            some: (_$, v) => v,
            none: () => isMatrix.ifElse(() => East.value(1.0), () => East.value(0.0)),
        });
        return East.struct(NnParamSpecType, { shape, init, trainable, decay, lr_scale: lrScale });
    },
);

/**
 * Build an {@link NnParamSpecType} East expression with sensible defaults.
 *
 * Accepts literals or East expressions for every field, including a dynamic
 * `ArrayExpr<IntegerType>` for `shape`.
 *
 * @param shape - Parameter dimensions (static array or dynamic `ArrayExpr<IntegerType>`)
 * @param opts - Initialisation, trainability, weight-decay multiplier, and learning-rate scale
 * @returns An East expression of {@link NnParamSpecType}
 */
export function paramSpec(
    shape: IntArrayInput,
    opts: ParamOptions = {},
): ExprType<typeof NnParamSpecType> {
    const shapeExpr = asIntArray(shape);
    if (shape instanceof Expr && (opts.init === undefined || opts.decay === undefined)) {
        return _paramSpecDynamic(
            shapeExpr,
            asOption<typeof NnInitType, NnInitSpec>(opts.init, NnInitType, asInit),
            asBool(opts.trainable ?? true),
            asOption<typeof FloatType, FloatInput>(opts.decay, FloatType, asFloat),
            asFloat(opts.lrScale ?? 1.0),
        );
    }
    const isMatrix = !Array.isArray(shape) ? false : shape.length >= 2;
    const init = asInit(opts.init ?? (isMatrix ? "xavier_uniform" : "zeros"));
    const decay = asFloat(opts.decay ?? (isMatrix ? 1.0 : 0.0));
    return East.struct(NnParamSpecType, {
        shape: shapeExpr,
        init,
        trainable: asBool(opts.trainable ?? true),
        decay,
        lr_scale: asFloat(opts.lrScale ?? 1.0),
    });
}

/**
 * Build an {@link NnRunConfigType} East expression with sensible defaults
 * (`device: "auto"`, `seed: 0n`, `training: false`, `precision: "f32"`).
 *
 * Every field accepts either a literal or an already-typed East expression.
 *
 * @param opts - Device, random seed, training mode, and forward precision
 * @returns An East expression of {@link NnRunConfigType}
 */
export function runConfig(opts: RunConfigOptions = {}): ExprType<typeof NnRunConfigType> {
    return East.struct(NnRunConfigType, {
        device: asEnum(opts.device ?? "auto", NnDeviceType),
        seed: asInt(opts.seed ?? 0n),
        training: asBool(opts.training ?? false),
        precision: asEnum(opts.precision ?? "f32", NnPrecisionType),
    });
}

/**
 * Build an {@link NnTrainConfigType} East expression with sensible defaults
 * for every optional field.
 *
 * Every enum, optional, scalar, and collection field accepts either a shorthand
 * literal or an already-typed East expression.
 *
 * @param opts - Training configuration options (`loss` is required)
 * @returns An East expression of {@link NnTrainConfigType}
 */
export function trainConfig(opts: TrainConfigOptions): ExprType<typeof NnTrainConfigType> {
    const metricsType = DictType(StringType, NnValidationType);
    let metricsExpr: DictExpr<typeof StringType, typeof NnValidationType>;
    if (opts.metrics === undefined) {
        metricsExpr = East.value(new Map(), metricsType) as DictExpr<typeof StringType, typeof NnValidationType>;
    } else if (opts.metrics instanceof Expr) {
        metricsExpr = widenExpr(opts.metrics, metricsType) as DictExpr<typeof StringType, typeof NnValidationType>;
    } else {
        const entries = Object.entries(opts.metrics).map(([k, v]): [ExprType<typeof StringType>, ExprType<typeof NnValidationType>] =>
            [East.value(k, StringType), asValidation(v)]);
        metricsExpr = East.value(new Map(entries), metricsType) as DictExpr<typeof StringType, typeof NnValidationType>;
    }

    const optimizer = opts.optimizer !== undefined
        ? widenExpr(opts.optimizer, NnOptimizerType)
        : East.inCase(NnOptimizerType, "adamw", {
            lr: asFloat(opts.lr ?? 1e-3),
            beta1: asFloat(opts.beta1 ?? 0.9),
            beta2: asFloat(opts.beta2 ?? 0.999),
            eps: asFloat(opts.eps ?? 1e-8),
            weight_decay: asFloat(opts.weightDecay ?? 0.0),
        });

    return East.struct(NnTrainConfigType, {
        loss: refName(opts.loss),
        loss_weight: asOption(opts.lossWeight, StringType, refName),
        validation: asOption(opts.validation, NnValidationType, asValidation),
        metrics: metricsExpr,
        optimizer,
        schedule: asSchedule(opts.schedule ?? "constant"),
        clip_norm: asOption(opts.clipNorm, FloatType, asFloat),
        ema: asOption(opts.ema, NnEmaType, asEmaStruct),
        shuffle: asBool(opts.shuffle ?? false),
        epochs: asInt(opts.epochs ?? 1n),
        patience: asOption(opts.patience, IntegerType, asInt),
        select: asEnum(opts.select ?? "best", NnSelectType),
        grad_accum_steps: asInt(opts.gradAccumSteps ?? 1n),
        precision: asEnum(opts.precision ?? "f32", NnPrecisionType),
        seed: asInt(opts.seed ?? 0n),
        device: asEnum(opts.device ?? "auto", NnDeviceType),
        recompute: asStrSet(opts.recompute ?? []),
        progress: asOption(opts.progress, IntegerType, asInt),
    });
}

// ============================================================================
// NnValueType pack / unwrap East functions
// ============================================================================

/** The East type of a tensor's elements. */
type NnElementType = typeof FloatType | typeof IntegerType | typeof BooleanType;

function makePackers<E extends NnElementType>(
    tag: NnDTypeName,
    elemType: E,
) {
    const packVec = East.function([VectorType(elemType)], NnValueType, (_$, v) =>
        East.inCase(NnValueType, tag, { shape: [v.length()], data: v }),
    );
    const packVecShape = East.function([VectorType(elemType), ArrayType(IntegerType)], NnValueType, (_$, v, shape) =>
        East.inCase(NnValueType, tag, { shape, data: v }),
    );
    const packMat = East.function([MatrixType(elemType)], NnValueType, (_$, m) =>
        East.inCase(NnValueType, tag, { shape: [m.rows(), m.cols()], data: m.toVector() }),
    );
    const packMatShape = East.function([MatrixType(elemType), ArrayType(IntegerType)], NnValueType, (_$, m, shape) =>
        East.inCase(NnValueType, tag, { shape, data: m.toVector() }),
    );
    const packScalar = East.function([elemType], NnValueType, (_$, x) =>
        East.inCase(NnValueType, tag, { shape: East.value([], ArrayType(IntegerType)), data: East.Vector.fill(1n, x) }),
    );
    return { packVec, packVecShape, packMat, packMatShape, packScalar };
}

const _packFloat = makePackers("float", FloatType);
const _packFloat64 = makePackers("float64", FloatType);
const _packInt = makePackers("integer", IntegerType);
const _packBool = makePackers("boolean", BooleanType);

// Declared over one element type, which holds a caller's packers, element
// type and data to one another; written over the three together, as the type
// an East function takes for an argument cannot be worked out from a type
// parameter. Each branch calls the packer whose argument its own check of the
// expression's East type has just established.
function packDispatch<E extends NnElementType>(
    packers: ReturnType<typeof makePackers<E>>,
    elemType: E,
    fnName: string,
    data: Expr<MatrixType<E>> | Expr<VectorType<E>> | Expr<E> | number | bigint | boolean,
    shape?: IntArrayInput,
): ExprType<typeof NnValueType>;
function packDispatch(
    packers: ReturnType<typeof makePackers<NnElementType>>,
    elemType: NnElementType,
    fnName: string,
    data: Expr | number | bigint | boolean,
    shape?: IntArrayInput,
): ExprType<typeof NnValueType> {
    const shapeExpr = shape !== undefined ? asIntArray(shape) : undefined;
    if (data instanceof Expr) {
        const t = exprType(data);
        if (t.type === "Matrix") {
            if (!isTypeEqual(t.element, elemType)) {
                throw new Error(`${fnName}: expected Matrix<${printType(elemType)}>, got ${printType(t)}`);
            }
            return shapeExpr !== undefined ? packers.packMatShape(data, shapeExpr) : packers.packMat(data);
        }
        if (t.type === "Vector") {
            if (!isTypeEqual(t.element, elemType)) {
                throw new Error(`${fnName}: expected Vector<${printType(elemType)}>, got ${printType(t)}`);
            }
            return shapeExpr !== undefined ? packers.packVecShape(data, shapeExpr) : packers.packVec(data);
        }
        if (isTypeEqual(t, elemType)) {
            // The same expression, at the element type the check found it to be of
            const element = widenExpr(data, elemType);
            if (shapeExpr !== undefined) {
                return packers.packVecShape(East.Vector.fill(1n, element), shapeExpr);
            }
            return packers.packScalar(element);
        }
        throw new Error(`${fnName}: expected Vector, Matrix, or ${printType(elemType)}, got ${printType(t)}`);
    }
    const scalar = elemType === FloatType
        ? asFloat(data as number)
        : elemType === IntegerType
            ? asInt(data as bigint | number)
            : asBool(data as boolean);
    if (shapeExpr !== undefined) {
        return packers.packVecShape(East.Vector.fill(1n, scalar), shapeExpr);
    }
    return packers.packScalar(scalar);
}

/**
 * Pack a `Vector<Float>`, `Matrix<Float>`, or `Float` scalar into {@link NnValueType} (`float` case).
 *
 * Defaults `shape` to `[length]` for a vector, `[rows, cols]` for a matrix, or `[]` for a scalar;
 * pass `shape` explicitly for higher-rank tensors.
 *
 * @param data - Float vector, float matrix, or float scalar
 * @param shape - Optional explicit tensor shape
 * @returns An East expression of {@link NnValueType}
 */
export function packFloat(
    data: Expr<MatrixType<typeof FloatType>> | Expr<VectorType<typeof FloatType>> | FloatInput,
    shape?: IntArrayInput,
): ExprType<typeof NnValueType> {
    return packDispatch(_packFloat, FloatType, "packFloat", data, shape);
}

/**
 * Pack a `Vector<Float>`, `Matrix<Float>`, or `Float` scalar into {@link NnValueType} (`float64` case).
 *
 * @param data - Float vector, float matrix, or float scalar
 * @param shape - Optional explicit tensor shape
 * @returns An East expression of {@link NnValueType}
 */
export function packFloat64(
    data: Expr<MatrixType<typeof FloatType>> | Expr<VectorType<typeof FloatType>> | FloatInput,
    shape?: IntArrayInput,
): ExprType<typeof NnValueType> {
    return packDispatch(_packFloat64, FloatType, "packFloat64", data, shape);
}

/**
 * Pack a `Vector<Integer>`, `Matrix<Integer>`, or `Integer` scalar into {@link NnValueType} (`integer` case).
 *
 * @param data - Integer vector, integer matrix, or integer scalar
 * @param shape - Optional explicit tensor shape
 * @returns An East expression of {@link NnValueType}
 */
export function packInt(
    data: Expr<MatrixType<typeof IntegerType>> | Expr<VectorType<typeof IntegerType>> | IntInput,
    shape?: IntArrayInput,
): ExprType<typeof NnValueType> {
    return packDispatch(_packInt, IntegerType, "packInt", data, shape);
}

/**
 * Pack a `Vector<Boolean>`, `Matrix<Boolean>`, or `Boolean` scalar into {@link NnValueType} (`boolean` case).
 *
 * @param data - Boolean vector, boolean matrix, or boolean scalar
 * @param shape - Optional explicit tensor shape
 * @returns An East expression of {@link NnValueType}
 */
export function packBool(
    data: Expr<MatrixType<typeof BooleanType>> | Expr<VectorType<typeof BooleanType>> | BoolInput,
    shape?: IntArrayInput,
): ExprType<typeof NnValueType> {
    return packDispatch(_packBool, BooleanType, "packBool", data, shape);
}

/** Extract the {@link TensorType} struct from a `float` {@link NnValueType} (errors on other cases). */
export const unwrapFloat = East.function([NnValueType], TensorType, (_$, v) =>
    v.match({
        float: (_$, t) => t,
        float64: () => East.error("unwrapFloat: expected 'float' tensor, got 'float64'"),
        integer: () => East.error("unwrapFloat: expected 'float' tensor, got 'integer'"),
        boolean: () => East.error("unwrapFloat: expected 'float' tensor, got 'boolean'"),
    }),
);

/** Extract the {@link TensorType} struct from a `float64` {@link NnValueType} (errors on other cases). */
export const unwrapFloat64 = East.function([NnValueType], TensorType, (_$, v) =>
    v.match({
        float: () => East.error("unwrapFloat64: expected 'float64' tensor, got 'float'"),
        float64: (_$, t) => t,
        integer: () => East.error("unwrapFloat64: expected 'float64' tensor, got 'integer'"),
        boolean: () => East.error("unwrapFloat64: expected 'float64' tensor, got 'boolean'"),
    }),
);

/** Extract the {@link IntegerTensorType} struct from an `integer` {@link NnValueType} (errors on other cases). */
export const unwrapInt = East.function([NnValueType], IntegerTensorType, (_$, v) =>
    v.match({
        float: () => East.error("unwrapInt: expected 'integer' tensor, got 'float'"),
        float64: () => East.error("unwrapInt: expected 'integer' tensor, got 'float64'"),
        integer: (_$, t) => t,
        boolean: () => East.error("unwrapInt: expected 'integer' tensor, got 'boolean'"),
    }),
);

/** Extract the {@link BooleanTensorType} struct from a `boolean` {@link NnValueType} (errors on other cases). */
export const unwrapBool = East.function([NnValueType], BooleanTensorType, (_$, v) =>
    v.match({
        float: () => East.error("unwrapBool: expected 'boolean' tensor, got 'float'"),
        float64: () => East.error("unwrapBool: expected 'boolean' tensor, got 'float64'"),
        integer: () => East.error("unwrapBool: expected 'boolean' tensor, got 'integer'"),
        boolean: (_$, t) => t,
    }),
);

/** Extract the flat `Vector<Float>` data from a `float` {@link NnValueType}. */
export const unwrapFloatVector = East.function([NnValueType], VectorType(FloatType), (_$, v) => unwrapFloat(v).data);

/** Extract the flat `Vector<Float>` data from a `float64` {@link NnValueType}. */
export const unwrapFloat64Vector = East.function([NnValueType], VectorType(FloatType), (_$, v) => unwrapFloat64(v).data);

/** Extract the flat `Vector<Integer>` data from an `integer` {@link NnValueType}. */
export const unwrapIntVector = East.function([NnValueType], VectorType(IntegerType), (_$, v) => unwrapInt(v).data);

/** Extract the flat `Vector<Boolean>` data from a `boolean` {@link NnValueType}. */
export const unwrapBoolVector = East.function([NnValueType], VectorType(BooleanType), (_$, v) => unwrapBool(v).data);

/** Extract a rank-2 `float` {@link NnValueType} as `Matrix<Float>` (safely handles 0-row / 0-col tensors). */
export const unwrapFloatMatrix = East.function([NnValueType], MatrixType(FloatType), ($, v) => {
    const t = $.const(unwrapFloat(v));
    $.if(East.notEqual(t.shape.size(), 2n), ($) => {
        $.error(East.str`unwrapFloatMatrix: expected rank-2 tensor, got rank ${t.shape.size()}`);
    });
    const rows = $.const(t.shape.get(0n));
    const cols = $.const(t.shape.get(1n));
    return East.equal(rows, 0n).bitOr(East.equal(cols, 0n)).ifElse(
        () => East.Matrix.zeros(rows, cols),
        () => t.data.toMatrix(rows, cols),
    );
});

/** Extract a rank-2 `float64` {@link NnValueType} as `Matrix<Float>` (safely handles 0-row / 0-col tensors). */
export const unwrapFloat64Matrix = East.function([NnValueType], MatrixType(FloatType), ($, v) => {
    const t = $.const(unwrapFloat64(v));
    $.if(East.notEqual(t.shape.size(), 2n), ($) => {
        $.error(East.str`unwrapFloat64Matrix: expected rank-2 tensor, got rank ${t.shape.size()}`);
    });
    const rows = $.const(t.shape.get(0n));
    const cols = $.const(t.shape.get(1n));
    return East.equal(rows, 0n).bitOr(East.equal(cols, 0n)).ifElse(
        () => East.Matrix.zeros(rows, cols),
        () => t.data.toMatrix(rows, cols),
    );
});

/** Extract a rank-2 `integer` {@link NnValueType} as `Matrix<Integer>` (safely handles 0-row / 0-col tensors). */
export const unwrapIntMatrix = East.function([NnValueType], MatrixType(IntegerType), ($, v) => {
    const t = $.const(unwrapInt(v));
    $.if(East.notEqual(t.shape.size(), 2n), ($) => {
        $.error(East.str`unwrapIntMatrix: expected rank-2 tensor, got rank ${t.shape.size()}`);
    });
    const rows = $.const(t.shape.get(0n));
    const cols = $.const(t.shape.get(1n));
    return East.equal(rows, 0n).bitOr(East.equal(cols, 0n)).ifElse(
        () => East.Matrix.fill(rows, cols, 0n),
        () => t.data.toMatrix(rows, cols),
    );
});

/** Extract a rank-2 `boolean` {@link NnValueType} as `Matrix<Boolean>` (safely handles 0-row / 0-col tensors). */
export const unwrapBoolMatrix = East.function([NnValueType], MatrixType(BooleanType), ($, v) => {
    const t = $.const(unwrapBool(v));
    $.if(East.notEqual(t.shape.size(), 2n), ($) => {
        $.error(East.str`unwrapBoolMatrix: expected rank-2 tensor, got rank ${t.shape.size()}`);
    });
    const rows = $.const(t.shape.get(0n));
    const cols = $.const(t.shape.get(1n));
    return East.equal(rows, 0n).bitOr(East.equal(cols, 0n)).ifElse(
        () => East.Matrix.fill(rows, cols, false),
        () => t.data.toMatrix(rows, cols),
    );
});

// ============================================================================
// TensorRef & MultiOutputRef — fluent East-backed operand handles
// ============================================================================

/** Scalar or tensor operand accepted by {@link TensorRef} arithmetic methods. */
export type TensorOrScalar = TensorRef | FloatInput | IntInput | BoolInput;

/**
 * Fluent handle to an input, parameter, or node inside a {@link NetBuilder}.
 *
 * `name` is an East `StringExpr` (already bound with `$.const` / `$.let` or a
 * literal), so reusing a `TensorRef` never re-emits or re-evaluates its node.
 */
export class TensorRef {
    readonly builder: NetBuilder;
    readonly name: StringExpr;
    readonly dtype: NnDTypeName | undefined;

    constructor(builder: NetBuilder, name: StringExpr, dtype?: NnDTypeName) {
        this.builder = builder;
        this.name = name;
        this.dtype = dtype;
    }

    /** Return a handle to the same tensor that emits subsequent ops into block `$`. */
    at<Ret>($: BlockBuilder<Ret>): TensorRef {
        return new TensorRef(this.builder.at($), this.name, this.dtype);
    }

    private coerce(other: TensorOrScalar, forceDtype?: NnDTypeName): TensorRef {
        if (other instanceof TensorRef) return other;
        if (forceDtype !== undefined) return this.builder.constant(other, forceDtype);
        if (other instanceof Expr) {
            const t = exprType(other);
            if (t.type === "Boolean") return this.builder.constant(other, "boolean");
            if (t.type === "Integer") {
                if (this.dtype === "integer") return this.builder.constant(other, "integer");
                const target: NnDTypeName = this.dtype === "float64" ? "float64" : "float";
                return this.builder.constant((other as IntegerExpr).toFloat(), target);
            }
            if (t.type === "Float") {
                const target: NnDTypeName = this.dtype === "float64" ? "float64" : "float";
                return this.builder.constant(other, target);
            }
            throw new Error(`TensorRef cannot coerce East expression of type ${printType(t)}`);
        }
        if (typeof other === "boolean") return this.builder.constant(other, "boolean");
        if (typeof other === "bigint") {
            const target: NnDTypeName = this.dtype === "integer" || this.dtype === "float64" ? this.dtype : "float";
            return this.builder.constant(other, target);
        }
        const target: NnDTypeName = this.dtype === "float64" ? "float64" : "float";
        return this.builder.constant(other, target);
    }

    // Binary element-wise
    add(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.add(this, this.coerce(other), name); }
    sub(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.sub(this, this.coerce(other), name); }
    mul(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.mul(this, this.coerce(other), name); }
    div(other: TensorOrScalar, name?: StrInput): TensorRef {
        const dt: NnDTypeName = this.dtype === "float64" ? "float64" : "float";
        return this.builder.div(this, this.coerce(other, dt), name);
    }
    floorDiv(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.floorDiv(this, this.coerce(other, "integer"), name); }
    pow(other: TensorOrScalar, name?: StrInput): TensorRef {
        const dt: NnDTypeName = this.dtype === "float64" ? "float64" : "float";
        return this.builder.pow(this, this.coerce(other, dt), name);
    }
    remainder(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.remainder(this, this.coerce(other), name); }
    maximum(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.maximum(this, this.coerce(other), name); }
    minimum(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.minimum(this, this.coerce(other), name); }
    eq(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.eq(this, this.coerce(other), name); }
    ne(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.ne(this, this.coerce(other), name); }
    lt(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.lt(this, this.coerce(other), name); }
    le(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.le(this, this.coerce(other), name); }
    gt(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.gt(this, this.coerce(other), name); }
    ge(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.ge(this, this.coerce(other), name); }
    logicalNot(name?: StrInput): TensorRef { return this.builder.logicalNot(this, name); }
    logicalAnd(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.logicalAnd(this, this.coerce(other, "boolean"), name); }
    logicalOr(other: TensorOrScalar, name?: StrInput): TensorRef { return this.builder.logicalOr(this, this.coerce(other, "boolean"), name); }

    // Unary element-wise
    neg(name?: StrInput): TensorRef { return this.builder.neg(this, name); }
    abs(name?: StrInput): TensorRef { return this.builder.abs(this, name); }
    floor(name?: StrInput): TensorRef { return this.builder.floor(this, name); }
    ceil(name?: StrInput): TensorRef { return this.builder.ceil(this, name); }
    round(name?: StrInput): TensorRef { return this.builder.round(this, name); }
    exp(name?: StrInput): TensorRef { return this.builder.exp(this, name); }
    expm1(name?: StrInput): TensorRef { return this.builder.expm1(this, name); }
    log(name?: StrInput): TensorRef { return this.builder.log(this, name); }
    log1p(name?: StrInput): TensorRef { return this.builder.log1p(this, name); }
    sqrt(name?: StrInput): TensorRef { return this.builder.sqrt(this, name); }
    erf(name?: StrInput): TensorRef { return this.builder.erf(this, name); }
    lgamma(name?: StrInput): TensorRef { return this.builder.lgamma(this, name); }
    softplus(name?: StrInput): TensorRef { return this.builder.softplus(this, name); }
    sigmoid(name?: StrInput): TensorRef { return this.builder.sigmoid(this, name); }
    tanh(name?: StrInput): TensorRef { return this.builder.tanh(this, name); }
    relu(name?: StrInput): TensorRef { return this.builder.relu(this, name); }
    gelu(approximate: "exact" | "tanh" | Expr<typeof NnGeluType> = "exact", name?: StrInput): TensorRef { return this.builder.gelu(this, approximate, name); }
    silu(name?: StrInput): TensorRef { return this.builder.silu(this, name); }
    clamp(min?: OptInput<typeof FloatType, FloatInput>, max?: OptInput<typeof FloatType, FloatInput>, name?: StrInput): TensorRef {
        return this.builder.clamp(this, min, max, name);
    }
    sin(name?: StrInput): TensorRef { return this.builder.sin(this, name); }
    cos(name?: StrInput): TensorRef { return this.builder.cos(this, name); }
    nanToNum(opts?: { nan?: FloatInput | undefined; posinf?: FloatInput | undefined; neginf?: FloatInput | undefined }, name?: StrInput): TensorRef {
        return this.builder.nanToNum(this, opts, name);
    }
    isNan(name?: StrInput): TensorRef { return this.builder.isNan(this, name); }
    isFinite(name?: StrInput): TensorRef { return this.builder.isFinite(this, name); }
    normalCdf(name?: StrInput): TensorRef { return this.builder.normalCdf(this, name); }
    logNormalCdf(name?: StrInput): TensorRef { return this.builder.logNormalCdf(this, name); }
    normalQuantile(name?: StrInput): TensorRef { return this.builder.normalQuantile(this, name); }
    log1mexp(name?: StrInput): TensorRef { return this.builder.log1mexp(this, name); }

    // Indexing, layout, and axis ops
    takeAlong(index: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.builder.takeAlong(this, index, axis, name); }
    maskSelect(mask: StrInput, name?: StrInput): TensorRef { return this.builder.maskSelect(this, mask, name); }
    repeat(counts: StrInput, name?: StrInput): TensorRef { return this.builder.repeat(this, counts, name); }
    split(axis: IntInput, sizes: IntArrayInput, part: IntInput, name?: StrInput): TensorRef { return this.builder.split(this, axis, sizes, part, name); }
    slice(axis: IntInput, start: IntInput, stop?: OptInput<typeof IntegerType, IntInput>, name?: StrInput): TensorRef {
        return this.builder.slice(this, axis, start, stop, name);
    }
    pad(axis: IntInput, before: IntInput, after: IntInput, mode: "zeros" | "replicate" | Expr<typeof NnPadModeType> = "zeros", name?: StrInput): TensorRef {
        return this.builder.pad(this, axis, before, after, mode, name);
    }
    reshape(shape: IntArrayInput, name?: StrInput): TensorRef { return this.builder.reshape(this, shape, name); }
    permute(axes: IntArrayInput, name?: StrInput): TensorRef { return this.builder.permute(this, axes, name); }
    broadcast(like: StrInput, name?: StrInput): TensorRef { return this.builder.broadcast(this, like, name); }
    cast(dtype: NnDTypeName | Expr<typeof NnDTypeType>, name?: StrInput): TensorRef { return this.builder.cast(this, dtype, name); }
    shapeOf(axis: IntInput, name?: StrInput): TensorRef { return this.builder.shapeOf(this, axis, name); }
    segmentReduce(segments: StrInput, size: StrInput, reduce: "sum" | "mean" | "max" | "min" | Expr<typeof NnReduceType>, name?: StrInput): TensorRef {
        return this.builder.segmentReduce(this, segments, size, reduce, name);
    }
    segmentSoftmax(segments: StrInput, name?: StrInput): TensorRef { return this.builder.segmentSoftmax(this, segments, name); }
    segmentLogSoftmax(segments: StrInput, name?: StrInput): TensorRef { return this.builder.segmentLogSoftmax(this, segments, name); }
    scatterAdd(index: StrInput, size: StrInput, name?: StrInput): TensorRef { return this.builder.scatterAdd(this, index, size, name); }
    sum(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.sum(this, axis, name); }
    mean(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.mean(this, axis, name); }
    max(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.max(this, axis, name); }
    min(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.min(this, axis, name); }
    logsumexp(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.logsumexp(this, axis, name); }
    softmax(axis: IntInput = -1n, name?: StrInput): TensorRef { return this.builder.softmax(this, axis, name); }
    logSoftmax(axis: IntInput = -1n, name?: StrInput): TensorRef { return this.builder.logSoftmax(this, axis, name); }
    cumsum(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.cumsum(this, axis, name); }
    cummax(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.cummax(this, axis, name); }
    cummin(axis: IntInput = 0n, name?: StrInput): TensorRef { return this.builder.cummin(this, axis, name); }
    argmax(axis: IntInput = -1n, name?: StrInput): TensorRef { return this.builder.argmax(this, axis, name); }
    argmin(axis: IntInput = -1n, name?: StrInput): TensorRef { return this.builder.argmin(this, axis, name); }
    argsort(axis: IntInput = -1n, descending: BoolInput = false, name?: StrInput): TensorRef { return this.builder.argsort(this, axis, descending, name); }

    // Dense, pooling, norm, embedding, attention, and training
    linear(inDim: IntInput, outDim: IntInput, opts?: LinearLayerOptions): TensorRef { return this.builder.linear(this, inDim, outDim, opts); }
    linearOp(weight: StrInput, bias?: OptInput<typeof StringType, StrInput>, name?: StrInput): TensorRef { return this.builder.linearOp(this, weight, bias, name); }
    conv1d(inChannels: IntInput, outChannels: IntInput, kernel: IntInput, opts?: ConvLayerOptions): TensorRef {
        return this.builder.conv1d(this, inChannels, outChannels, kernel, opts);
    }
    conv1dOp(weight: StrInput, opts?: { bias?: OptInput<typeof StringType, StrInput>; stride?: IntInput | undefined; dilation?: IntInput | undefined; groups?: IntInput | undefined; name?: StrInput | undefined }): TensorRef {
        return this.builder.conv1dOp(this, weight, opts);
    }
    conv2d(inChannels: IntInput, outChannels: IntInput, kernel: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>, opts?: ConvLayerOptions): TensorRef {
        return this.builder.conv2d(this, inChannels, outChannels, kernel, opts);
    }
    conv2dOp(weight: StrInput, opts?: { bias?: OptInput<typeof StringType, StrInput>; stride?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>> | undefined; dilation?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>> | undefined; groups?: IntInput | undefined; name?: StrInput | undefined }): TensorRef {
        return this.builder.conv2dOp(this, weight, opts);
    }
    avgPool1d(kernel: IntInput, stride?: IntInput, name?: StrInput): TensorRef { return this.builder.avgPool1d(this, kernel, stride, name); }
    maxPool1d(kernel: IntInput, stride?: IntInput, name?: StrInput): TensorRef { return this.builder.maxPool1d(this, kernel, stride, name); }
    maxPool2d(kernel: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>, stride?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>, name?: StrInput): TensorRef {
        return this.builder.maxPool2d(this, kernel, stride, name);
    }
    upsampleNearest(scale: IntInput, name?: StrInput): TensorRef { return this.builder.upsampleNearest(this, scale, name); }
    upsampleLinear(scale: IntInput, name?: StrInput): TensorRef { return this.builder.upsampleLinear(this, scale, name); }
    layerNorm(dim: IntInput, opts?: NormLayerOptions): TensorRef { return this.builder.layerNorm(this, dim, opts); }
    layerNormOp(opts?: { weight?: OptInput<typeof StringType, StrInput>; bias?: OptInput<typeof StringType, StrInput>; eps?: FloatInput | undefined; name?: StrInput | undefined }): TensorRef {
        return this.builder.layerNormOp(this, opts);
    }
    rmsNorm(dim: IntInput, opts?: NormLayerOptions): TensorRef { return this.builder.rmsNorm(this, dim, opts); }
    rmsNormOp(opts?: { weight?: OptInput<typeof StringType, StrInput>; eps?: FloatInput | undefined; name?: StrInput | undefined }): TensorRef {
        return this.builder.rmsNormOp(this, opts);
    }
    groupNorm(groups: IntInput, channels: IntInput, opts?: NormLayerOptions): TensorRef { return this.builder.groupNorm(this, groups, channels, opts); }
    groupNormOp(groups: IntInput, opts?: { weight?: OptInput<typeof StringType, StrInput>; bias?: OptInput<typeof StringType, StrInput>; eps?: FloatInput | undefined; name?: StrInput | undefined }): TensorRef {
        return this.builder.groupNormOp(this, groups, opts);
    }
    embedding(numEmbeddings: IntInput, embeddingDim: IntInput, opts?: EmbeddingLayerOptions): TensorRef {
        return this.builder.embedding(this, numEmbeddings, embeddingDim, opts);
    }
    rotary(positions: StrInput, heads: IntInput, opts?: { base?: FloatInput | undefined; convention?: "halves" | "interleaved" | Expr<typeof NnRotaryType> | undefined; name?: StrInput | undefined }): TensorRef {
        return this.builder.rotary(this, positions, heads, opts);
    }
    dropout(p: FloatInput, name?: StrInput): TensorRef { return this.builder.dropout(this, p, name); }
    stopGradient(name?: StrInput): TensorRef { return this.builder.stopGradient(this, name); }
}

/** Handle returned by {@link NetBuilder.call} and {@link NetBuilder.loop}. */
export class MultiOutputRef {
    readonly builder: NetBuilder;
    readonly name: StringExpr;

    constructor(builder: NetBuilder, name: StringExpr) {
        this.builder = builder;
        this.name = name;
    }

    /** Return a view of this handle whose selected outputs emit into block `$`. */
    at<Ret>($: BlockBuilder<Ret>): MultiOutputRef {
        return new MultiOutputRef(this.builder.at($), this.name);
    }

    /** Select one named output `"<node>.<outputName>"`. */
    out(outputName: StrInput, dtype?: NnDTypeName): TensorRef {
        return new TensorRef(this.builder, East.str`${this.name}.${asStr(outputName)}`, dtype);
    }

    /** Refer to the bare node name when the module or loop has exactly one output. */
    single(dtype?: NnDTypeName): TensorRef {
        return new TensorRef(this.builder, this.name, dtype);
    }
}

// ============================================================================
// NetBuilder — strictly East-IR graph builder
// ============================================================================

interface BuilderState {
    readonly inputs: DictExpr<typeof StringType, typeof NnInputSpecType>;
    readonly params: DictExpr<typeof StringType, typeof NnParamSpecType>;
    readonly modules: DictExpr<typeof StringType, typeof NetType>;
    readonly nodes: ArrayExpr<typeof NnNodeType>;
    readonly sep: string;
}

/**
 * Strictly East-only fluent graph builder emitting {@link NetType} IR inside
 * an `East.function` body.
 *
 * All graph state (`inputs`, `params`, `modules`, `nodes`) lives in East IR
 * collections allocated in the root block `$`, and node names are allocated
 * dynamically from `nodes.size()`, making the builder safe inside `$.if`,
 * `$.while`, and `$.for` via `g.at($)` and `g.let(ref)`.
 *
 * Auto-parameterised layers default to PyTorch-compatible dot-separated
 * parameter names (`sep: "."`, e.g. `"fc.weight"`, `"layers.0.conv.bias"`).
 */
export class NetBuilder {
    private readonly state: BuilderState;
    private readonly $b: BlockBuilder<EastType>;

    /**
     * @param $ - The block to emit into, without its return type ({@link createNetBuilder} takes a block as it is)
     * @param opts - Optional builder settings (`sep`, defaulting to `"."`)
     * @param existingState - Another builder's graph state to share, for a view into another block
     */
    constructor($: BlockBuilder<EastType>, opts?: NetBuilderOptions, existingState?: BuilderState) {
        this.$b = $;
        if (existingState !== undefined) {
            this.state = existingState;
        } else {
            this.state = {
                inputs: $.const(new Map(), DictType(StringType, NnInputSpecType)) as DictExpr<typeof StringType, typeof NnInputSpecType>,
                params: $.const(new Map(), DictType(StringType, NnParamSpecType)) as DictExpr<typeof StringType, typeof NnParamSpecType>,
                modules: $.const(new Map(), DictType(StringType, NetType)) as DictExpr<typeof StringType, typeof NetType>,
                nodes: $.const([], ArrayType(NnNodeType)) as ArrayExpr<typeof NnNodeType>,
                sep: opts?.sep ?? ".",
            };
        }
    }

    /** Separator joining layer prefix and parameter suffix (`"."` by default). */
    get sep(): string {
        return this.state.sep;
    }

    /** Return a lightweight view sharing this builder's state but emitting into block `$`. */
    at<Ret>($: BlockBuilder<Ret>): NetBuilder {
        return new NetBuilder(blockOf($), undefined, this.state);
    }

    /** Bind a mutable East `String` variable holding a tensor operand name (reassign with `$.assign(h.name, nxt.name)`). */
    let(initial: StrInput, dtype?: NnDTypeName): TensorRef {
        const variable = this.$b.let(refName(initial), StringType) as StringExpr;
        const inferred = dtype ?? (initial instanceof TensorRef ? initial.dtype : undefined);
        return new TensorRef(this, variable, inferred);
    }

    /** Wrap an existing operand name (static or dynamic `StringExpr`) as a {@link TensorRef}. */
    ref(name: StrInput, dtype?: NnDTypeName): TensorRef {
        const inferred = dtype ?? (name instanceof TensorRef ? name.dtype : undefined);
        return new TensorRef(this, refName(name), inferred);
    }

    // ---- Internal IR emission -----------------------------------------------

    private autoName(hint: string): StringExpr {
        return East.str`${hint}_${this.state.nodes.size()}`;
    }

    private freshNodeName(hint: string, name?: StrInput): StringExpr {
        if (name === undefined) {
            return this.$b.const(this.autoName(hint), StringType) as StringExpr;
        }
        if (typeof name === "string") {
            if (name.includes(".")) {
                return this.$b.const(this.autoName(hint), StringType) as StringExpr;
            }
            return East.value(name, StringType) as StringExpr;
        }
        const nExpr = this.$b.const(asStr(name), StringType) as StringExpr;
        return this.$b.const(
            nExpr.contains(".").ifElse(() => this.autoName(hint), () => nExpr),
            StringType,
        ) as StringExpr;
    }

    private layerPrefix(hint: string, name?: StrInput): StringExpr {
        if (name === undefined) return this.$b.const(this.autoName(hint), StringType) as StringExpr;
        if (typeof name === "string") return East.value(name, StringType) as StringExpr;
        return this.$b.const(asStr(name), StringType) as StringExpr;
    }

    private emit(hint: string, tag: string, payload: Record<string, unknown>, name?: StrInput, dtype?: NnDTypeName): TensorRef {
        const nodeName = this.freshNodeName(hint, name);
        const op = East.inCase(NnOpType, tag, payload);
        this.$b(this.state.nodes.pushLast(East.struct(NnNodeType, { name: nodeName, op })));
        return new TensorRef(this, nodeName, dtype);
    }

    private optParam(
        flag: BoolInput,
        paramName: StringExpr,
        shape: IntArrayInput,
        opts: ParamOptions,
    ): OptInput<typeof StringType, TensorRef> {
        if (typeof flag === "boolean") {
            if (!flag) return undefined;
            return this.param(paramName, shape, opts);
        }
        const optVar = this.$b.let(East.value(none, OptionType(StringType)), OptionType(StringType));
        this.$b.if(asBool(flag), ($tb) => {
            const p = this.at($tb).param(paramName, shape, opts);
            $tb.assign(optVar, East.inCase(OptionType(StringType), "some", p.name));
        });
        return optVar as Expr<OptionType<typeof StringType>>;
    }

    // ---- Graph structure declarations ---------------------------------------

    /** Declare a network input (`dtype` defaults to `"float"`). */
    input(name: StrInput, rank: IntInput, dtype: NnDTypeName | Expr<typeof NnDTypeType> = "float"): TensorRef {
        const nameExpr = typeof name === "string"
            ? East.value(name, StringType) as StringExpr
            : this.$b.const(asStr(name), StringType) as StringExpr;
        const spec = East.struct(NnInputSpecType, { dtype: asEnum(dtype, NnDTypeType), rank: asInt(rank) });
        this.$b(this.state.inputs.insert(nameExpr, spec));
        return new TensorRef(this, nameExpr, typeof dtype === "string" ? dtype : undefined);
    }

    /** Declare a parameter tensor directly (dot-separated names such as `"fc.weight"` are supported). */
    param(name: StrInput, shape: IntArrayInput, opts: ParamOptions = {}): TensorRef {
        const nameExpr = typeof name === "string"
            ? East.value(name, StringType) as StringExpr
            : this.$b.const(asStr(name), StringType) as StringExpr;
        this.$b(this.state.params.insert(nameExpr, paramSpec(shape, opts)));
        return new TensorRef(this, nameExpr, "float");
    }

    /**
     * Register a reusable sub-module by name (fluent: returns `this`).
     *
     * Accepts either a {@link NetType} expression directly or a block-first
     * callback `($, sub) => outputs`.
     */
    module(name: StrInput, netOrFn: Expr<typeof NetType> | NetBuildCallback): this {
        let subNet: ExprType<typeof NetType>;
        if (typeof netOrFn === "function") {
            const sub = new NetBuilder(this.$b, { sep: this.state.sep });
            const res = netOrFn(this.$b, sub);
            subNet = res instanceof Expr && isTypeEqual(exprType(res), NetType)
                ? res as ExprType<typeof NetType>
                : sub.build(res as RefDictInput);
        } else {
            subNet = widenExpr(netOrFn, NetType);
        }
        this.$b(this.state.modules.insert(asStr(name), subNet));
        return this;
    }

    /** Finalise and return a {@link NetType} East expression. */
    build(outputs: RefDictInput): ExprType<typeof NetType> {
        return East.struct(NetType, {
            inputs: this.state.inputs,
            params: this.state.params,
            modules: this.state.modules,
            nodes: this.state.nodes,
            outputs: asRefDict(outputs),
        });
    }

    // ---- Indexing and layout ------------------------------------------------

    gather(table: StrInput, index: StrInput, name?: StrInput): TensorRef {
        return this.emit("gather", "gather", { table: refName(table), index: refName(index) }, name);
    }

    takeAlong(x: StrInput, index: StrInput, axis: IntInput, name?: StrInput): TensorRef {
        return this.emit("take_along", "take_along", { x: refName(x), index: refName(index), axis: asInt(axis) }, name);
    }

    maskSelect(x: StrInput, mask: StrInput, name?: StrInput): TensorRef {
        return this.emit("mask_select", "mask_select", { x: refName(x), mask: refName(mask) }, name);
    }

    maskIndices(mask: StrInput, name?: StrInput): TensorRef {
        return this.emit("mask_indices", "mask_indices", { mask: refName(mask) }, name, "integer");
    }

    repeat(x: StrInput, counts: StrInput, name?: StrInput): TensorRef {
        return this.emit("repeat", "repeat", { x: refName(x), counts: refName(counts) }, name);
    }

    range(start: IntInput, stop: StrInput, step: IntInput = 1n, name?: StrInput): TensorRef {
        return this.emit("range", "range", { start: asInt(start), stop: refName(stop), step: asInt(step) }, name, "integer");
    }

    searchsorted(sorted: StrInput, values: StrInput, right: BoolInput = false, name?: StrInput): TensorRef {
        return this.emit("searchsorted", "searchsorted", { sorted: refName(sorted), values: refName(values), right: asBool(right) }, name, "integer");
    }

    embeddingBag(
        table: StrInput, index: StrInput, segments: StrInput, size: StrInput,
        weights?: OptInput<typeof StringType, StrInput>, name?: StrInput,
    ): TensorRef {
        return this.emit("embedding_bag", "embedding_bag", {
            table: refName(table),
            index: refName(index),
            weights: asOption(weights, StringType, refName),
            segments: refName(segments),
            size: refName(size),
        }, name);
    }

    segmentReduce(
        x: StrInput, segments: StrInput, size: StrInput,
        reduce: "sum" | "mean" | "max" | "min" | Expr<typeof NnReduceType>, name?: StrInput,
    ): TensorRef {
        return this.emit("segment_reduce", "segment_reduce", {
            x: refName(x), segments: refName(segments), size: refName(size), reduce: asEnum(reduce, NnReduceType),
        }, name);
    }

    segmentSoftmax(x: StrInput, segments: StrInput, name?: StrInput): TensorRef {
        return this.emit("segment_softmax", "segment_softmax", { x: refName(x), segments: refName(segments) }, name);
    }

    segmentLogSoftmax(x: StrInput, segments: StrInput, name?: StrInput): TensorRef {
        return this.emit("segment_log_softmax", "segment_log_softmax", { x: refName(x), segments: refName(segments) }, name);
    }

    scatterAdd(x: StrInput, index: StrInput, size: StrInput, name?: StrInput): TensorRef {
        return this.emit("scatter_add", "scatter_add", { x: refName(x), index: refName(index), size: refName(size) }, name);
    }

    scatterUpdate(target: StrInput, index: StrInput, values: StrInput, name?: StrInput): TensorRef {
        return this.emit("scatter_update", "scatter_update", { target: refName(target), index: refName(index), values: refName(values) }, name);
    }

    concat(inputs: StrArrayInput, axis: IntInput, name?: StrInput): TensorRef {
        return this.emit("concat", "concat", { inputs: asStrArray(inputs), axis: asInt(axis) }, name);
    }

    split(x: StrInput, axis: IntInput, sizes: IntArrayInput, part: IntInput, name?: StrInput): TensorRef {
        return this.emit("split", "split", { x: refName(x), axis: asInt(axis), sizes: asIntArray(sizes), part: asInt(part) }, name);
    }

    slice(x: StrInput, axis: IntInput, start: IntInput, stop?: OptInput<typeof IntegerType, IntInput>, name?: StrInput): TensorRef {
        return this.emit("slice", "slice", {
            x: refName(x), axis: asInt(axis), start: asInt(start), stop: asOption(stop, IntegerType, asInt),
        }, name);
    }

    pad(
        x: StrInput, axis: IntInput, before: IntInput, after: IntInput,
        mode: "zeros" | "replicate" | Expr<typeof NnPadModeType> = "zeros", name?: StrInput,
    ): TensorRef {
        return this.emit("pad", "pad", {
            x: refName(x), axis: asInt(axis), before: asInt(before), after: asInt(after), mode: asEnum(mode, NnPadModeType),
        }, name);
    }

    reshape(x: StrInput, shape: IntArrayInput, name?: StrInput): TensorRef {
        return this.emit("reshape", "reshape", { x: refName(x), shape: asIntArray(shape) }, name);
    }

    permute(x: StrInput, axes: IntArrayInput, name?: StrInput): TensorRef {
        return this.emit("permute", "permute", { x: refName(x), axes: asIntArray(axes) }, name);
    }

    broadcast(x: StrInput, like: StrInput, name?: StrInput): TensorRef {
        return this.emit("broadcast", "broadcast", { x: refName(x), like: refName(like) }, name);
    }

    where(cond: StrInput, a: StrInput, b: StrInput, name?: StrInput): TensorRef {
        return this.emit("where", "where", { cond: refName(cond), a: refName(a), b: refName(b) }, name);
    }

    constant(
        value: Expr<typeof NnConstantType> | FloatInput | IntInput | BoolInput,
        dtype?: NnDTypeName,
        name?: StrInput,
    ): TensorRef {
        let payload: ExprType<typeof NnConstantType>;
        let dt: NnDTypeName | undefined = dtype;
        if (value instanceof Expr && isSubtype(exprType(value), NnConstantType)) {
            payload = widenExpr(value, NnConstantType);
            dt = undefined;
        } else if (dtype === "float64") {
            payload = East.inCase(NnConstantType, "float64", asFloatOrFromInt(value as FloatInput | IntInput));
        } else if (dtype === "float") {
            payload = East.inCase(NnConstantType, "float", asFloatOrFromInt(value as FloatInput | IntInput));
        } else if (dtype === "integer") {
            payload = East.inCase(NnConstantType, "integer", asInt(value as IntInput));
        } else if (dtype === "boolean") {
            payload = East.inCase(NnConstantType, "boolean", asBool(value as BoolInput));
        } else if (value instanceof Expr) {
            const t = exprType(value);
            if (t.type === "Boolean") {
                dt = "boolean";
                payload = East.inCase(NnConstantType, "boolean", value);
            } else if (t.type === "Integer") {
                dt = "integer";
                payload = East.inCase(NnConstantType, "integer", value);
            } else if (t.type === "Float") {
                dt = "float";
                payload = East.inCase(NnConstantType, "float", value);
            } else {
                throw new Error(`constant() cannot infer NnDType from East type ${printType(t)}`);
            }
        } else if (typeof value === "boolean") {
            dt = "boolean";
            payload = East.inCase(NnConstantType, "boolean", value);
        } else if (typeof value === "bigint") {
            dt = "integer";
            payload = East.inCase(NnConstantType, "integer", value);
        } else {
            dt = "float";
            payload = East.inCase(NnConstantType, "float", value as number);
        }
        return this.emit("const", "constant", { value: payload }, name, dt);
    }

    cast(x: StrInput, dtype: NnDTypeName | Expr<typeof NnDTypeType>, name?: StrInput): TensorRef {
        return this.emit("cast", "cast", { x: refName(x), dtype: asEnum(dtype, NnDTypeType) }, name, typeof dtype === "string" ? dtype : undefined);
    }

    shapeOf(x: StrInput, axis: IntInput, name?: StrInput): TensorRef {
        return this.emit("shape", "shape_of", { x: refName(x), axis: asInt(axis) }, name, "integer");
    }

    // ---- Dense (low-level ops + PyTorch-compatible auto-param layers) -------

    linearOp(x: StrInput, weight: StrInput, bias?: OptInput<typeof StringType, StrInput>, name?: StrInput): TensorRef {
        return this.emit("linear", "linear", { x: refName(x), weight: refName(weight), bias: asOption(bias, StringType, refName) }, name);
    }

    /** Linear layer `x·Wᵀ + b`, auto-declaring `{name}{sep}weight` (`decay: 1.0`) and optional `{name}{sep}bias` (`decay: 0.0`). */
    linear(x: StrInput, inDim: IntInput, outDim: IntInput, opts: LinearLayerOptions = {}): TensorRef {
        const prefix = this.layerPrefix("fc", opts.name);
        const sep = this.state.sep;
        const w = this.param(East.str`${prefix}${sep}weight`, [outDim, inDim], {
            init: opts.init ?? "xavier_uniform",
            trainable: opts.trainable,
            decay: opts.decay ?? 1.0,
            lrScale: opts.lrScale,
        });
        const b = this.optParam(opts.bias ?? true, East.str`${prefix}${sep}bias`, [outDim], {
            init: opts.biasInit ?? "zeros",
            trainable: opts.trainable,
            decay: opts.biasDecay ?? 0.0,
            lrScale: opts.lrScale,
        });
        return this.linearOp(x, w, b, opts.name !== undefined ? prefix : undefined);
    }

    einsum(subscripts: StrInput, inputs: StrArrayInput, name?: StrInput): TensorRef {
        return this.emit("einsum", "einsum", { subscripts: asStr(subscripts), inputs: asStrArray(inputs) }, name);
    }

    conv1dOp(
        x: StrInput, weight: StrInput,
        opts: { bias?: OptInput<typeof StringType, StrInput>; stride?: IntInput | undefined; dilation?: IntInput | undefined; groups?: IntInput | undefined; name?: StrInput | undefined } = {},
    ): TensorRef {
        return this.emit("conv1d", "conv1d", {
            x: refName(x),
            weight: refName(weight),
            bias: asOption(opts.bias, StringType, refName),
            stride: asInt(opts.stride ?? 1n),
            dilation: asInt(opts.dilation ?? 1n),
            groups: asInt(opts.groups ?? 1n),
        }, opts.name);
    }

    /** 1D convolution auto-declaring `{name}{sep}weight` `[out, in/groups, kernel]` and optional `{name}{sep}bias`. */
    conv1d(x: StrInput, inChannels: IntInput, outChannels: IntInput, kernel: IntInput, opts: ConvLayerOptions = {}): TensorRef {
        const prefix = this.layerPrefix("conv1d", opts.name);
        const sep = this.state.sep;
        const groups = opts.groups ?? 1n;
        const inPerGroup = (groups === 1n || groups === 1) ? asInt(inChannels) : asInt(inChannels).divide(asInt(groups));
        const w = this.param(East.str`${prefix}${sep}weight`, [outChannels, inPerGroup, kernel], {
            init: opts.init ?? "kaiming_uniform", trainable: opts.trainable, decay: opts.decay ?? 1.0, lrScale: opts.lrScale,
        });
        const b = this.optParam(opts.bias ?? true, East.str`${prefix}${sep}bias`, [outChannels], {
            init: opts.biasInit ?? "zeros", trainable: opts.trainable, decay: opts.biasDecay ?? 0.0, lrScale: opts.lrScale,
        });
        const stride = Array.isArray(opts.stride) ? opts.stride[0] : (opts.stride as IntInput | undefined);
        const dilation = Array.isArray(opts.dilation) ? opts.dilation[0] : (opts.dilation as IntInput | undefined);
        return this.conv1dOp(x, w, { bias: b, stride, dilation, groups, name: opts.name !== undefined ? prefix : undefined });
    }

    conv2dOp(
        x: StrInput, weight: StrInput,
        opts: { bias?: OptInput<typeof StringType, StrInput>; stride?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>> | undefined; dilation?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>> | undefined; groups?: IntInput | undefined; name?: StrInput | undefined } = {},
    ): TensorRef {
        return this.emit("conv2d", "conv2d", {
            x: refName(x),
            weight: refName(weight),
            bias: asOption(opts.bias, StringType, refName),
            stride: asIntPair(opts.stride ?? [1n, 1n], this.$b),
            dilation: asIntPair(opts.dilation ?? [1n, 1n], this.$b),
            groups: asInt(opts.groups ?? 1n),
        }, opts.name);
    }

    /** 2D convolution auto-declaring `{name}{sep}weight` `[out, in/groups, kh, kw]` and optional `{name}{sep}bias`. */
    conv2d(
        x: StrInput, inChannels: IntInput, outChannels: IntInput,
        kernel: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>,
        opts: ConvLayerOptions = {},
    ): TensorRef {
        const prefix = this.layerPrefix("conv2d", opts.name);
        const sep = this.state.sep;
        const groups = opts.groups ?? 1n;
        const inPerGroup = (groups === 1n || groups === 1) ? asInt(inChannels) : asInt(inChannels).divide(asInt(groups));
        let kh: IntegerExpr;
        let kw: IntegerExpr;
        if (kernel instanceof Expr && isTypeEqual(exprType(kernel), ArrayType(IntegerType))) {
            const kArr = this.$b.const(kernel as Expr<ArrayType<typeof IntegerType>>, ArrayType(IntegerType)) as ArrayExpr<typeof IntegerType>;
            kh = kArr.get(0n);
            kw = kArr.get(1n);
        } else if (kernel instanceof Expr) {
            const kVal = this.$b.const(widenExpr(kernel, IntegerType), IntegerType) as IntegerExpr;
            kh = kVal;
            kw = kVal;
        } else if (Array.isArray(kernel)) {
            kh = asInt(kernel[0]);
            kw = asInt(kernel[1]);
        } else {
            kh = asInt(kernel as IntInput);
            kw = asInt(kernel as IntInput);
        }
        const w = this.param(East.str`${prefix}${sep}weight`, [outChannels, inPerGroup, kh, kw], {
            init: opts.init ?? "kaiming_uniform", trainable: opts.trainable, decay: opts.decay ?? 1.0, lrScale: opts.lrScale,
        });
        const b = this.optParam(opts.bias ?? true, East.str`${prefix}${sep}bias`, [outChannels], {
            init: opts.biasInit ?? "zeros", trainable: opts.trainable, decay: opts.biasDecay ?? 0.0, lrScale: opts.lrScale,
        });
        return this.conv2dOp(x, w, {
            bias: b, stride: opts.stride, dilation: opts.dilation, groups, name: opts.name !== undefined ? prefix : undefined,
        });
    }

    avgPool1d(x: StrInput, kernel: IntInput, stride?: IntInput, name?: StrInput): TensorRef {
        const k = stride === undefined && kernel instanceof Expr ? this.$b.const(asInt(kernel), IntegerType) as IntegerExpr : asInt(kernel);
        return this.emit("avg_pool1d", "avg_pool1d", { x: refName(x), kernel: k, stride: stride !== undefined ? asInt(stride) : k }, name);
    }

    maxPool1d(x: StrInput, kernel: IntInput, stride?: IntInput, name?: StrInput): TensorRef {
        const k = stride === undefined && kernel instanceof Expr ? this.$b.const(asInt(kernel), IntegerType) as IntegerExpr : asInt(kernel);
        return this.emit("max_pool1d", "max_pool1d", { x: refName(x), kernel: k, stride: stride !== undefined ? asInt(stride) : k }, name);
    }

    maxPool2d(
        x: StrInput,
        kernel: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>,
        stride?: IntInput | readonly [IntInput, IntInput] | Expr<ArrayType<typeof IntegerType>>,
        name?: StrInput,
    ): TensorRef {
        const kn = asIntPair(kernel, this.$b);
        if (stride === undefined) {
            const bound = this.$b.const(kn, ArrayType(IntegerType)) as ArrayExpr<typeof IntegerType>;
            return this.emit("max_pool2d", "max_pool2d", { x: refName(x), kernel: bound, stride: bound }, name);
        }
        return this.emit("max_pool2d", "max_pool2d", { x: refName(x), kernel: kn, stride: asIntPair(stride, this.$b) }, name);
    }

    upsampleNearest(x: StrInput, scale: IntInput, name?: StrInput): TensorRef {
        return this.emit("upsample_nearest", "upsample_nearest", { x: refName(x), scale: asInt(scale) }, name);
    }

    upsampleLinear(x: StrInput, scale: IntInput, name?: StrInput): TensorRef {
        return this.emit("upsample_linear", "upsample_linear", { x: refName(x), scale: asInt(scale) }, name);
    }

    layerNormOp(x: StrInput, opts: { weight?: OptInput<typeof StringType, StrInput>; bias?: OptInput<typeof StringType, StrInput>; eps?: FloatInput | undefined; name?: StrInput | undefined } = {}): TensorRef {
        return this.emit("layer_norm", "layer_norm", {
            x: refName(x),
            weight: asOption(opts.weight, StringType, refName),
            bias: asOption(opts.bias, StringType, refName),
            eps: asFloat(opts.eps ?? 1e-5),
        }, opts.name);
    }

    /** LayerNorm auto-declaring `{name}{sep}weight` and `{name}{sep}bias` when `affine` is true. */
    layerNorm(x: StrInput, dim: IntInput, opts: NormLayerOptions = {}): TensorRef {
        const prefix = this.layerPrefix("ln", opts.name);
        const sep = this.state.sep;
        const affine = opts.affine ?? true;
        const w = this.optParam(affine, East.str`${prefix}${sep}weight`, [dim], { init: "ones", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale });
        const b = this.optParam(affine, East.str`${prefix}${sep}bias`, [dim], { init: "zeros", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale });
        return this.layerNormOp(x, { weight: w, bias: b, eps: opts.eps, name: opts.name !== undefined ? prefix : undefined });
    }

    rmsNormOp(x: StrInput, opts: { weight?: OptInput<typeof StringType, StrInput>; eps?: FloatInput | undefined; name?: StrInput | undefined } = {}): TensorRef {
        return this.emit("rms_norm", "rms_norm", {
            x: refName(x),
            weight: asOption(opts.weight, StringType, refName),
            eps: asFloat(opts.eps ?? 1e-6),
        }, opts.name);
    }

    /** RMSNorm auto-declaring `{name}{sep}weight` when `affine` is true. */
    rmsNorm(x: StrInput, dim: IntInput, opts: NormLayerOptions = {}): TensorRef {
        const prefix = this.layerPrefix("rmsn", opts.name);
        const sep = this.state.sep;
        const w = this.optParam(opts.affine ?? true, East.str`${prefix}${sep}weight`, [dim], { init: "ones", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale });
        return this.rmsNormOp(x, { weight: w, eps: opts.eps, name: opts.name !== undefined ? prefix : undefined });
    }

    groupNormOp(x: StrInput, groups: IntInput, opts: { weight?: OptInput<typeof StringType, StrInput>; bias?: OptInput<typeof StringType, StrInput>; eps?: FloatInput | undefined; name?: StrInput | undefined } = {}): TensorRef {
        return this.emit("group_norm", "group_norm", {
            x: refName(x),
            groups: asInt(groups),
            weight: asOption(opts.weight, StringType, refName),
            bias: asOption(opts.bias, StringType, refName),
            eps: asFloat(opts.eps ?? 1e-5),
        }, opts.name);
    }

    /** GroupNorm auto-declaring `{name}{sep}weight` and `{name}{sep}bias` when `affine` is true. */
    groupNorm(x: StrInput, groups: IntInput, channels: IntInput, opts: NormLayerOptions = {}): TensorRef {
        const prefix = this.layerPrefix("gn", opts.name);
        const sep = this.state.sep;
        const affine = opts.affine ?? true;
        const w = this.optParam(affine, East.str`${prefix}${sep}weight`, [channels], { init: "ones", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale });
        const b = this.optParam(affine, East.str`${prefix}${sep}bias`, [channels], { init: "zeros", trainable: opts.trainable, decay: opts.decay ?? 0.0, lrScale: opts.lrScale });
        return this.groupNormOp(x, groups, { weight: w, bias: b, eps: opts.eps, name: opts.name !== undefined ? prefix : undefined });
    }

    /** Embedding lookup auto-declaring `{name}{sep}weight` `[numEmbeddings, embeddingDim]` (`decay: 0.0`). */
    embedding(index: StrInput, numEmbeddings: IntInput, embeddingDim: IntInput, opts: EmbeddingLayerOptions = {}): TensorRef {
        const prefix = this.layerPrefix("emb", opts.name);
        const sep = this.state.sep;
        const w = this.param(East.str`${prefix}${sep}weight`, [numEmbeddings, embeddingDim], {
            init: opts.init ?? { normal: 0.02 },
            trainable: opts.trainable,
            decay: opts.decay ?? 0.0,
            lrScale: opts.lrScale,
        });
        return this.gather(w, index, opts.name !== undefined ? prefix : undefined);
    }

    // ---- Element-wise -------------------------------------------------------

    private binDtype(a: StrInput, b: StrInput): NnDTypeName | undefined {
        const da = a instanceof TensorRef ? a.dtype : undefined;
        const db = b instanceof TensorRef ? b.dtype : undefined;
        if (da === "float64" || db === "float64") return "float64";
        return da ?? db;
    }

    add(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("add", "add", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    sub(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("sub", "sub", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    mul(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("mul", "mul", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    div(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("div", "div", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    floorDiv(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("floor_div", "floor_div", { a: refName(a), b: refName(b) }, name, "integer"); }
    pow(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("pow", "pow", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    remainder(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("remainder", "remainder", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    maximum(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("maximum", "maximum", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }
    minimum(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("minimum", "minimum", { a: refName(a), b: refName(b) }, name, this.binDtype(a, b)); }

    neg(x: StrInput, name?: StrInput): TensorRef { return this.emit("neg", "neg", { x: refName(x) }, name, x instanceof TensorRef ? x.dtype : undefined); }
    abs(x: StrInput, name?: StrInput): TensorRef { return this.emit("abs", "abs", { x: refName(x) }, name, x instanceof TensorRef ? x.dtype : undefined); }
    floor(x: StrInput, name?: StrInput): TensorRef { return this.emit("floor", "floor", { x: refName(x) }, name); }
    ceil(x: StrInput, name?: StrInput): TensorRef { return this.emit("ceil", "ceil", { x: refName(x) }, name); }
    round(x: StrInput, name?: StrInput): TensorRef { return this.emit("round", "round", { x: refName(x) }, name); }
    exp(x: StrInput, name?: StrInput): TensorRef { return this.emit("exp", "exp", { x: refName(x) }, name); }
    expm1(x: StrInput, name?: StrInput): TensorRef { return this.emit("expm1", "expm1", { x: refName(x) }, name); }
    log(x: StrInput, name?: StrInput): TensorRef { return this.emit("log", "log", { x: refName(x) }, name); }
    log1p(x: StrInput, name?: StrInput): TensorRef { return this.emit("log1p", "log1p", { x: refName(x) }, name); }
    sqrt(x: StrInput, name?: StrInput): TensorRef { return this.emit("sqrt", "sqrt", { x: refName(x) }, name); }
    erf(x: StrInput, name?: StrInput): TensorRef { return this.emit("erf", "erf", { x: refName(x) }, name); }
    lgamma(x: StrInput, name?: StrInput): TensorRef { return this.emit("lgamma", "lgamma", { x: refName(x) }, name); }
    softplus(x: StrInput, name?: StrInput): TensorRef { return this.emit("softplus", "softplus", { x: refName(x) }, name); }
    sigmoid(x: StrInput, name?: StrInput): TensorRef { return this.emit("sigmoid", "sigmoid", { x: refName(x) }, name); }
    tanh(x: StrInput, name?: StrInput): TensorRef { return this.emit("tanh", "tanh", { x: refName(x) }, name); }
    relu(x: StrInput, name?: StrInput): TensorRef { return this.emit("relu", "relu", { x: refName(x) }, name); }
    silu(x: StrInput, name?: StrInput): TensorRef { return this.emit("silu", "silu", { x: refName(x) }, name); }
    sin(x: StrInput, name?: StrInput): TensorRef { return this.emit("sin", "sin", { x: refName(x) }, name); }
    cos(x: StrInput, name?: StrInput): TensorRef { return this.emit("cos", "cos", { x: refName(x) }, name); }
    isNan(x: StrInput, name?: StrInput): TensorRef { return this.emit("is_nan", "is_nan", { x: refName(x) }, name, "boolean"); }
    isFinite(x: StrInput, name?: StrInput): TensorRef { return this.emit("is_finite", "is_finite", { x: refName(x) }, name, "boolean"); }
    normalCdf(x: StrInput, name?: StrInput): TensorRef { return this.emit("normal_cdf", "normal_cdf", { x: refName(x) }, name); }
    logNormalCdf(x: StrInput, name?: StrInput): TensorRef { return this.emit("log_normal_cdf", "log_normal_cdf", { x: refName(x) }, name); }
    normalQuantile(x: StrInput, name?: StrInput): TensorRef { return this.emit("normal_quantile", "normal_quantile", { x: refName(x) }, name); }
    log1mexp(x: StrInput, name?: StrInput): TensorRef { return this.emit("log1mexp", "log1mexp", { x: refName(x) }, name); }

    gelu(x: StrInput, approximate: "exact" | "tanh" | Expr<typeof NnGeluType> = "exact", name?: StrInput): TensorRef {
        return this.emit("gelu", "gelu", { x: refName(x), approximate: asEnum(approximate, NnGeluType) }, name);
    }

    clamp(x: StrInput, min?: OptInput<typeof FloatType, FloatInput>, max?: OptInput<typeof FloatType, FloatInput>, name?: StrInput): TensorRef {
        return this.emit("clamp", "clamp", {
            x: refName(x), min: asOption(min, FloatType, asFloat), max: asOption(max, FloatType, asFloat),
        }, name);
    }

    nanToNum(x: StrInput, opts: { nan?: FloatInput | undefined; posinf?: FloatInput | undefined; neginf?: FloatInput | undefined } = {}, name?: StrInput): TensorRef {
        return this.emit("nan_to_num", "nan_to_num", {
            x: refName(x), nan: asFloat(opts.nan ?? 0.0), posinf: asFloat(opts.posinf ?? 0.0), neginf: asFloat(opts.neginf ?? 0.0),
        }, name);
    }

    eq(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("eq", "eq", { a: refName(a), b: refName(b) }, name, "boolean"); }
    ne(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("ne", "ne", { a: refName(a), b: refName(b) }, name, "boolean"); }
    lt(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("lt", "lt", { a: refName(a), b: refName(b) }, name, "boolean"); }
    le(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("le", "le", { a: refName(a), b: refName(b) }, name, "boolean"); }
    gt(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("gt", "gt", { a: refName(a), b: refName(b) }, name, "boolean"); }
    ge(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("ge", "ge", { a: refName(a), b: refName(b) }, name, "boolean"); }
    logicalNot(x: StrInput, name?: StrInput): TensorRef { return this.emit("logical_not", "logical_not", { x: refName(x) }, name, "boolean"); }
    logicalAnd(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("logical_and", "logical_and", { a: refName(a), b: refName(b) }, name, "boolean"); }
    logicalOr(a: StrInput, b: StrInput, name?: StrInput): TensorRef { return this.emit("logical_or", "logical_or", { a: refName(a), b: refName(b) }, name, "boolean"); }

    // ---- Along an axis ------------------------------------------------------

    sum(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("sum", "sum", { x: refName(x), axis: asInt(axis) }, name); }
    mean(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("mean", "mean", { x: refName(x), axis: asInt(axis) }, name); }
    max(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("max", "max", { x: refName(x), axis: asInt(axis) }, name); }
    min(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("min", "min", { x: refName(x), axis: asInt(axis) }, name); }
    logsumexp(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("logsumexp", "logsumexp", { x: refName(x), axis: asInt(axis) }, name); }
    softmax(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("softmax", "softmax", { x: refName(x), axis: asInt(axis) }, name); }
    logSoftmax(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("log_softmax", "log_softmax", { x: refName(x), axis: asInt(axis) }, name); }
    cumsum(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("cumsum", "cumsum", { x: refName(x), axis: asInt(axis) }, name); }
    cummax(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("cummax", "cummax", { x: refName(x), axis: asInt(axis) }, name); }
    cummin(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("cummin", "cummin", { x: refName(x), axis: asInt(axis) }, name); }
    argmax(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("argmax", "argmax", { x: refName(x), axis: asInt(axis) }, name, "integer"); }
    argmin(x: StrInput, axis: IntInput, name?: StrInput): TensorRef { return this.emit("argmin", "argmin", { x: refName(x), axis: asInt(axis) }, name, "integer"); }

    argsort(x: StrInput, axis: IntInput, descending: BoolInput = false, name?: StrInput): TensorRef {
        return this.emit("argsort", "argsort", { x: refName(x), axis: asInt(axis), descending: asBool(descending) }, name, "integer");
    }

    // ---- Attention ----------------------------------------------------------

    attention(q: StrInput, k: StrInput, v: StrInput, heads: IntInput, opts: AttentionOptions = {}): TensorRef {
        return this.emit("attn", "attention", {
            q: refName(q),
            k: refName(k),
            v: refName(v),
            heads: asInt(heads),
            mask: asMask(opts.mask ?? "none"),
            bias: asOption(opts.bias, StringType, refName),
            scale: asOption(opts.scale, FloatType, asFloat),
            dropout: asAttentionDropout(opts.dropout ?? "none"),
        }, opts.name);
    }

    rotary(
        x: StrInput, positions: StrInput, heads: IntInput,
        opts: { base?: FloatInput | undefined; convention?: "halves" | "interleaved" | Expr<typeof NnRotaryType> | undefined; name?: StrInput | undefined } = {},
    ): TensorRef {
        return this.emit("rotary", "rotary", {
            x: refName(x),
            positions: refName(positions),
            heads: asInt(heads),
            base: asFloat(opts.base ?? 10000.0),
            convention: asEnum(opts.convention ?? "halves", NnRotaryType),
        }, opts.name);
    }

    // ---- Training and noise -------------------------------------------------

    dropout(x: StrInput, p: FloatInput, name?: StrInput): TensorRef {
        return this.emit("dropout", "dropout", { x: refName(x), p: asFloat(p) }, name);
    }

    stopGradient(x: StrInput, name?: StrInput): TensorRef {
        return this.emit("stop_grad", "stop_gradient", { x: refName(x) }, name);
    }

    randomNormal(like: StrInput, opts: { keys?: OptInput<typeof StringType, StrInput>; dtype?: OptInput<typeof NnDTypeType, NnDTypeName | Expr<typeof NnDTypeType>>; name?: StrInput | undefined } = {}): TensorRef {
        return this.emit("randn", "random_normal", {
            like: refName(like),
            keys: asOption(opts.keys, StringType, refName),
            dtype: asOption(opts.dtype, NnDTypeType, (d) => asEnum(d, NnDTypeType)),
        }, opts.name, typeof opts.dtype === "string" ? opts.dtype : undefined);
    }

    randomUniform(like: StrInput, opts: { keys?: OptInput<typeof StringType, StrInput>; dtype?: OptInput<typeof NnDTypeType, NnDTypeName | Expr<typeof NnDTypeType>>; name?: StrInput | undefined } = {}): TensorRef {
        return this.emit("randu", "random_uniform", {
            like: refName(like),
            keys: asOption(opts.keys, StringType, refName),
            dtype: asOption(opts.dtype, NnDTypeType, (d) => asEnum(d, NnDTypeType)),
        }, opts.name, typeof opts.dtype === "string" ? opts.dtype : undefined);
    }

    // ---- Structure ----------------------------------------------------------

    /**
     * Invoke a registered sub-module (`opts.prefix` defaults to `""`, resolving
     * top-level parameter names with no leading dot).
     */
    call(module: StrInput, inputs: RefDictInput, opts: CallOptions = {}): MultiOutputRef {
        const ref = this.emit("call", "call", {
            module: asStr(module),
            prefix: asStr(opts.prefix ?? ""),
            inputs: asRefDict(inputs),
            training: asOption(opts.training, BooleanType, asBool),
            precision: asOption(opts.precision, NnPrecisionType, (p) => asEnum(p, NnPrecisionType)),
        }, opts.name);
        return new MultiOutputRef(this, ref.name);
    }

    /** Iterate a body {@link NetType} (or block-first `($, sub) => outputs` callback) over carried tensors. */
    loop(opts: {
        body: Expr<typeof NetType> | NetBuildCallback;
        carried: RefDictInput;
        inputs?: RefDictInput | undefined;
        step?: OptInput<typeof StringType, StrInput>;
        steps: NnStepsSpec;
        name?: StrInput | undefined;
    }): MultiOutputRef {
        let bodyNet: ExprType<typeof NetType>;
        if (typeof opts.body === "function") {
            const sub = new NetBuilder(this.$b, { sep: this.state.sep });
            const res = opts.body(this.$b, sub);
            bodyNet = res instanceof Expr && isTypeEqual(exprType(res), NetType)
                ? res as ExprType<typeof NetType>
                : sub.build(res as RefDictInput);
        } else {
            bodyNet = widenExpr(opts.body, NetType);
        }
        const ref = this.emit("loop", "loop", {
            body: bodyNet,
            carried: asRefDict(opts.carried),
            inputs: opts.inputs !== undefined ? asRefDict(opts.inputs) : East.value(new Map(), DictType(StringType, StringType)),
            step: asOption(opts.step, StringType, asStr),
            steps: asSteps(opts.steps),
        }, opts.name);
        return new MultiOutputRef(this, ref.name);
    }
}

/**
 * Create a strictly East-only {@link NetBuilder} bound to the current East block `$`.
 *
 * @param $ - The block builder of the enclosing `East.function`
 * @param opts - Optional builder settings (`sep`, defaulting to `"."`)
 * @returns A fresh {@link NetBuilder}
 */
export function createNetBuilder<Ret>($: BlockBuilder<Ret>, opts?: NetBuilderOptions): NetBuilder {
    return new NetBuilder(blockOf($), opts);
}

/**
 * Build a {@link NetType} East expression inside an `East.function` body using
 * a block-first callback `($, g) => outputs`.
 *
 * @param $ - The block builder of the enclosing `East.function`
 * @param fn - Block-first callback receiving `($, g)` and returning the output bindings (or a built `NetType`)
 * @param opts - Optional builder settings (`sep`, defaulting to `"."`)
 * @returns A {@link NetType} East expression
 */
export function buildNet<Ret>(
    $: BlockBuilder<Ret>,
    fn: NetBuildCallback<Ret>,
    opts?: NetBuilderOptions,
): ExprType<typeof NetType> {
    const g = new NetBuilder(blockOf($), opts);
    const res = fn($, g);
    if (res instanceof Expr && isTypeEqual(exprType(res), NetType)) {
        return res as ExprType<typeof NetType>;
    }
    return g.build(res as RefDictInput);
}
