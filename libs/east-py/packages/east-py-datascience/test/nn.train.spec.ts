/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * nn_train (east-workspace#1357): on both runners — the python interpreter and
 * east-c-datascience on libtorch, the same optimiser and kernels. The weight
 * decay per parameter, the EMA's warm-up, the seeded shuffle, the weighted
 * validation, the epoch-stepped schedules and recompute are R18–R23.
 */
import { East, FloatType, OptionType, variant, some, none, type ValueTypeOf } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { NeuralNet, NetType, NnBatchType, NnDeviceType, NnPrecisionType, NnValueType, NnWeightsType, NnRunConfigType, NnTrainConfigType } from "@elaraai/east-py-datascience";
import * as ex from "./nn.examples.js";
import * as ref from "./nn.reference.generated.js";
import * as train from "./nn.train.reference.generated.js";

type Config = ValueTypeOf<typeof NnTrainConfigType>;
type Net = ValueTypeOf<typeof NetType>;
type NnValue = ValueTypeOf<typeof NnValueType>;
type ParamSpec = ValueTypeOf<typeof NeuralNet.Types.NnParamSpecType>;

/** A configuration from the defaults: AdamW at `lr`, no decay, constant, f32, the CPU, seed 1. */
const config = (over: Partial<Config> & { loss: string }): Config => ({
    loss_weight: none,
    validation: none,
    metrics: new Map(),
    optimizer: variant("adamw", { lr: 0.1, beta1: 0.9, beta2: 0.999, eps: 1e-8, weight_decay: 0.0 }),
    schedule: variant("constant", null),
    clip_norm: none,
    ema: none,
    shuffle: false,
    epochs: 1n,
    patience: none,
    select: variant("best", null),
    grad_accum_steps: 1n,
    precision: variant("f32", null),
    seed: 1n,
    device: variant("cpu", null),
    recompute: new Set<string>(),
    progress: none,
    ...over,
});

/** y = x·w (+ b) through a linear layer, the loss the mean squared error; `vsum` its sum, `w` a rank-0 weight input. */
const regression = (bias: boolean, extra: Net["nodes"] = [], outputs: [string, string][] = []): Net => {
    const params: [string, ParamSpec][] = [
        ["weight", { shape: [1n, 1n], init: variant("constant", 0.0), trainable: true, decay: 1.0, lr_scale: 1.0 }],
        ["frozen", { shape: [1n], init: variant("constant", 7.0), trainable: false, decay: 1.0, lr_scale: 1.0 }],
    ];
    if (bias) params.push(["b", { shape: [1n], init: variant("zeros", null), trainable: true, decay: 0.0, lr_scale: 1.0 }]);
    return {
    inputs: new Map([
        ["x", { dtype: variant("float", null), rank: 2n }],
        ["target", { dtype: variant("float", null), rank: 2n }],
        ["w", { dtype: variant("float", null), rank: 0n }],
    ]),
    params: new Map(params),
    modules: new Map(),
    nodes: [
        { name: "pred", op: variant("linear", { x: "x", weight: "weight", bias: bias ? some("b") : none }) },
        { name: "err", op: variant("sub", { a: "pred", b: "target" }) },
        { name: "sq", op: variant("mul", { a: "err", b: "err" }) },
        { name: "flat", op: variant("reshape", { x: "sq", shape: [-1n] }) },
        { name: "loss", op: variant("mean", { x: "flat", axis: 0n }) },
        { name: "vsum", op: variant("sum", { x: "flat", axis: 0n }) },
        ...extra,
    ],
    outputs: new Map([["loss", "loss"], ["pred", "pred"], ["vsum", "vsum"], ["w", "w"], ["sq", "sq"], ...outputs]),
    };
};
const sample = (xs: number[], targets: number[], weight: number): ValueTypeOf<typeof NnBatchType> => new Map([
    ["x", variant("float", { shape: [BigInt(xs.length), 1n], data: new Float64Array(xs) })],
    ["target", variant("float", { shape: [BigInt(targets.length), 1n], data: new Float64Array(targets) })],
    ["w", variant("float", { shape: [], data: new Float64Array([weight]) })],
]);

describeEast("NeuralNet training", test => {
    Assert.examples(test, { nnTrain: ex.nnTrain, nnModularTrain: ex.nnModularTrain });

    test("nn_train minimises the loss, keeps a history and stops early on patience", $ => {
        const net = $.let(regression(true), NetType);
        const batch = $.let(sample([0, 1, 2, 3], [1, 3, 5, 7], 1.0), NnBatchType);
        const cfg = $.let(config({
            loss: "loss",
            validation: some({ value: "loss", weight: none }),
            schedule: variant("warmup_linear", { warmup_steps: 5n, unit: variant("step", null) }),
            clip_norm: some(10.0),
            epochs: 400n,
            patience: some(30n),
        }), NnTrainConfigType);

        const result = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [batch], cfg));

        // the loss fell by orders of magnitude, early stopping ended the run, the best epoch is on record
        const n = $.let(result.history.length());
        $(Assert.greater(n, 30n));
        $(Assert.less(n, 400n));
        $(Assert.less(result.history.get(n.subtract(1n)).loss, result.history.get(0n).loss.divide(100.0)));
        // the validation is measured after the epoch's steps, so it already trails the training loss
        $(Assert.less(result.history.get(0n).validation.unwrap(), result.history.get(0n).loss));
        $(Assert.greater(result.best_epoch, 0n));
        $(Assert.lessEqual(result.best_epoch, n));
        $(Assert.less(result.weights.get("weight").data.get(0n).subtract(2.0).abs(), 0.2));
        $(Assert.less(result.weights.get("b").data.get(0n).subtract(1.0).abs(), 0.3));
        // a frozen parameter comes back as it went in
        $(Assert.equal(result.weights.get("frozen").data, new Float64Array([7.0])));
        // the warmup: the first epoch's rate is a fifth of the full rate
        $(Assert.less(result.history.get(0n).learning_rate.subtract(0.02).abs(), 1e-9));
    });

    test("nn_train keeps an exponential moving average when asked, and refuses a non-scalar loss", $ => {
        const net = $.let(regression(false), NetType);
        const batch = $.let(sample([1, 2], [2, 4], 1.0), NnBatchType);
        const ema = $.let(config({ loss: "loss", ema: some({ decay: 0.5, warmup: false }), epochs: 20n }), NnTrainConfigType);
        const plain = $.let(config({ loss: "loss", epochs: 20n }), NnTrainConfigType);
        const withEma = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [], ema));
        const without = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [], plain));
        // the average lags the raw weights toward the start
        $(Assert.less(withEma.weights.get("weight").data.get(0n), without.weights.get("weight").data.get(0n)));
        $(Assert.greater(withEma.weights.get("weight").data.get(0n), 0.0));
        const bad = $.let(config({ loss: "sq" }), NnTrainConfigType);
        $(Assert.throws(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [], bad), /nn_train: the loss output 'sq' must be a scalar, got rank 2/));
    });

    // ========================================================================
    // R18: a weight decay per parameter
    // ========================================================================

    test("one AdamW step with a weight decay per parameter group answers what torch's optimiser answers", $ => {
        const net = $.let(train.mlp, NetType);
        const initial = $.let(train.initial, NnWeightsType);
        const cfg = $.let(config({
            loss: "loss",
            optimizer: variant("adamw", { lr: 0.05, beta1: 0.9, beta2: 0.999, eps: 1e-8, weight_decay: 0.1 }),
            seed: 0n,
        }), NnTrainConfigType);
        const result = $.let(NeuralNet.train(net, initial, [$.let(train.stepBatch, NnBatchType)], [], cfg));
        const want = $.let(train.stepped, NnWeightsType);
        for (const name of ["w1", "b1", "w2"]) {
            const got = $.let(result.weights.get(name).data);
            const expected = $.let(want.get(name).data);
            $(Assert.lessEqual(got.map(($, v, i) => v.subtract(expected.get(i)).abs()).max(), 1e-6));
        }
        // the groups matter: a non-decaying bias moves as the gradient alone moves it, a decaying matrix less
        const undecayed = $.let(NeuralNet.train(net, initial, [$.let(train.stepBatch, NnBatchType)], [],
            $.let(config({ loss: "loss", optimizer: variant("adamw", { lr: 0.05, beta1: 0.9, beta2: 0.999, eps: 1e-8, weight_decay: 0.0 }), seed: 0n }), NnTrainConfigType)));
        $(Assert.lessEqual(undecayed.weights.get("b1").data.map(($, v, i) => v.subtract(result.weights.get("b1").data.get(i)).abs()).max(), 1e-6));
        $(Assert.greater(undecayed.weights.get("w1").data.map(($, v, i) => v.subtract(result.weights.get("w1").data.get(i)).abs()).max(), 1e-4));
    });

    // ========================================================================
    // R19: the average's warm-up
    // ========================================================================

    test("the EMA warms up as min(decay, (1 + s)/(10 + s)) and otherwise moves by its decay", $ => {
        const net = $.let(regression(false), NetType);
        const batch = $.let(sample([1, 2], [2, 4], 1.0), NnBatchType);
        const w0 = $.let(NeuralNet.init(net, 0n));
        // the raw trajectory: the weights after 1, 2 and 3 steps (one batch an epoch, a constant rate)
        const raw = (epochs: bigint) => $.let(NeuralNet.train(net, w0, [batch], [], $.let(config({ loss: "loss", epochs }), NnTrainConfigType)).weights.get("weight").data.get(0n));
        const w1 = raw(1n), w2 = raw(2n), w3 = raw(3n);
        const start = $.let(w0.get("weight").data.get(0n));
        for (const [warmup, d1, d2, d3] of [[true, 0.1, 2 / 11, 0.25], [false, 0.9, 0.9, 0.9]] as const) {
            const e1 = $.let(start.multiply(d1).add(w1.multiply(1 - d1)));
            const e2 = $.let(e1.multiply(d2).add(w2.multiply(1 - d2)));
            const e3 = $.let(e2.multiply(d3).add(w3.multiply(1 - d3)));
            const result = $.let(NeuralNet.train(net, w0, [batch], [], $.let(config({ loss: "loss", epochs: 3n, ema: some({ decay: 0.9, warmup }) }), NnTrainConfigType)));
            $(Assert.lessEqual(result.weights.get("weight").data.get(0n).subtract(e3).abs(), 1e-5));
        }
    });

    // ========================================================================
    // R20: the seeded shuffle
    // ========================================================================

    test("an epoch run in the seeded shuffle's order answers the pinned weights, on every runner", $ => {
        const net = $.let(train.mlp, NetType);
        const initial = $.let(train.initial, NnWeightsType);
        const batches = train.epochBatches.map(b => $.let(b, NnBatchType));
        const optimizer = variant("adamw", { lr: 0.05, beta1: 0.9, beta2: 0.999, eps: 1e-8, weight_decay: 0.1 });
        const shuffled = $.let(NeuralNet.train(net, initial, batches, [], $.let(config({ loss: "loss", optimizer, shuffle: true, seed: 3n }), NnTrainConfigType)));
        const want = $.let(train.shuffled, NnWeightsType);
        for (const name of ["w1", "b1", "w2"]) {
            const got = $.let(shuffled.weights.get(name).data);
            const expected = $.let(want.get(name).data);
            $(Assert.lessEqual(got.map(($, v, i) => v.subtract(expected.get(i)).abs()).max(), 1e-6));
        }
        // the order matters: the same epoch in the batches' own order ends elsewhere
        const ordered = $.let(NeuralNet.train(net, initial, batches, [], $.let(config({ loss: "loss", optimizer, shuffle: false, seed: 3n }), NnTrainConfigType)));
        $(Assert.greater(ordered.weights.get("w1").data.map(($, v, i) => v.subtract(shuffled.weights.get("w1").data.get(i)).abs()).max(), 1e-4));
    });

    // ========================================================================
    // R21: the validation as a value and a weight
    // ========================================================================

    test("the validation is the summed value over the summed weight, batches of unequal weight included", $ => {
        const net = $.let(regression(false), NetType);
        const batch = $.let(sample([1, 2], [2, 4], 1.0), NnBatchType);
        const small = $.let(sample([3], [5], 1.0), NnBatchType);
        const large = $.let(sample([1, 2, 3], [2, 4, 7], 3.0), NnBatchType);
        const weighted = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [small, large],
            $.let(config({ loss: "loss", validation: some({ value: "vsum", weight: some("w") }), epochs: 2n }), NnTrainConfigType)));
        // what each validation batch answers on the epoch's weights
        const runCfg = $.let(NeuralNet.runConfig({ device: "cpu", seed: 1n }), NnRunConfigType);
        const vsum = (b: typeof small) => $.let(NeuralNet.run(net, weighted.weights, b, ["vsum"], runCfg).get("vsum").unwrap("float").data.get(0n));
        const s = vsum(small), l = vsum(large);
        const last = $.let(weighted.history.get(1n).validation.unwrap());
        $(Assert.lessEqual(last.subtract(s.add(l).divide(4.0)).abs(), 1e-5));
        // without a weight each batch counts once: the mean of the values
        const mean = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [small, large],
            $.let(config({ loss: "loss", validation: some({ value: "vsum", weight: none }), epochs: 2n }), NnTrainConfigType)));
        const s2 = $.let(NeuralNet.run(net, mean.weights, small, ["vsum"], runCfg).get("vsum").unwrap("float").data.get(0n));
        const l2 = $.let(NeuralNet.run(net, mean.weights, large, ["vsum"], runCfg).get("vsum").unwrap("float").data.get(0n));
        $(Assert.lessEqual(mean.history.get(1n).validation.unwrap().subtract(s2.add(l2).divide(2.0)).abs(), 1e-5));
        $(Assert.greater(last.subtract(mean.history.get(1n).validation.unwrap()).abs(), 1e-6));
    });

    // ========================================================================
    // R23: epoch-stepped schedules, and recompute
    // ========================================================================

    test("a schedule counts steps or epochs as its unit says", $ => {
        const net = $.let(regression(false), NetType);
        const batches = [sample([1], [2], 1.0), sample([2], [4], 1.0), sample([3], [6], 1.0)].map(b => $.let(b, NnBatchType));
        const byEpoch = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), batches, [],
            $.let(config({ loss: "loss", schedule: variant("warmup_linear", { warmup_steps: 2n, unit: variant("epoch", null) }), epochs: 4n }), NnTrainConfigType)));
        const rates = $.let(byEpoch.history.map(($, h) => h.learning_rate));
        $(Assert.equal(rates.length(), 4n));
        for (const [i, want] of [[0, 0.05], [1, 0.1], [2, 0.1], [3, 0.1]] as const) $(Assert.lessEqual(rates.get(BigInt(i)).subtract(want).abs(), 1e-9));
        // by step, the same warm-up is over within the first epoch's three steps: its last step runs at the full rate
        const byStep = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), batches, [],
            $.let(config({ loss: "loss", schedule: variant("warmup_linear", { warmup_steps: 2n, unit: variant("step", null) }), epochs: 2n }), NnTrainConfigType)));
        $(Assert.lessEqual(byStep.history.get(0n).learning_rate.subtract(0.1).abs(), 1e-9));
        // a cosine over epochs: the rate at each epoch's start — warm for one epoch, then the cosine from the
        // full rate toward min_lr over what is left (progress (i − warmup)/(epochs − warmup): 0, then ½)
        const cosine = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), batches, [],
            $.let(config({ loss: "loss", schedule: variant("warmup_cosine", { warmup_steps: 1n, min_lr: 0.01, unit: variant("epoch", null) }), epochs: 3n }), NnTrainConfigType)));
        for (const [i, want] of [[0, 0.1], [1, 0.1], [2, 0.01 + 0.09 * 0.5 * (1 + Math.cos(Math.PI * 0.5))]] as const)
            $(Assert.lessEqual(cosine.history.get(BigInt(i)).learning_rate.subtract(want).abs(), 1e-9));
    });

    test("a module recomputed in the backward pass trains to the same weights", $ => {
        const family = ref.conditionedUnet;
        const net = $.let(family.net, NetType);
        const weights = $.let(family.weights, NnWeightsType);
        const batch = $.let(family.batch, NnBatchType);
        const optimizer = variant("adamw", { lr: 3e-3, beta1: 0.9, beta2: 0.999, eps: 1e-8, weight_decay: 0.01 });
        const kept = $.let(NeuralNet.train(net, weights, [batch], [], $.let(config({ loss: "loss", optimizer, epochs: 2n, seed: 0n }), NnTrainConfigType)));
        const recomputed = $.let(NeuralNet.train(net, weights, [batch], [], $.let(config({ loss: "loss", optimizer, epochs: 2n, seed: 0n, recompute: new Set(["unet", "film"]) }), NnTrainConfigType)));
        $(Assert.lessEqual(kept.history.get(1n).loss.subtract(recomputed.history.get(1n).loss).abs(), 1e-6));
        for (const name of ["unet.wt", "unet.down1.conv_w", "unet.out_w", "cond.wf"]) {
            const a = $.let(kept.weights.get(name).data);
            const b = $.let(recomputed.weights.get(name).data);
            $(Assert.lessEqual(a.map(($, v, i) => v.subtract(b.get(i)).abs()).max(), 1e-5));
        }
    });

    // ========================================================================
    // R31–R44 + log1mexp backward fix
    // ========================================================================

    test("R31: per-parameter lr_scale scales each AdamW group's effective learning rate under schedules", $ => {
        // Three identical scalar parameters starting at 0, minimising (w1 - 2)^2 + (w2 - 2)^2 + (w0 - 2)^2:
        // w1 has lr_scale 1.0, w2 has lr_scale 2.0 (moves twice as far on step 1!), w0 has lr_scale 0.0 (stays at 0!)
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const target = g.input("target", 1);
            const w1 = g.param("w1", [1], { init: { constant: 0.0 }, decay: 0.0, lrScale: 1.0 });
            const w2 = g.param("w2", [1], { init: { constant: 0.0 }, decay: 0.0, lrScale: 2.0 });
            const w0 = g.param("w0", [1], { init: { constant: 0.0 }, decay: 0.0, lrScale: 0.0 });
            const e1 = g.sub(w1, target), e2 = g.sub(w2, target), e0 = g.sub(w0, target);
            const sq = g.add(g.add(g.mul(e1, e1), g.mul(e2, e2)), g.mul(e0, e0));
            return { loss: g.mean(sq, 0) };
        }));
        const b = $.let(new Map([["target", variant("float", { shape: [1n], data: new Float64Array([2.0]) })]]), NnBatchType);
        const cfg = $.const(NeuralNet.trainConfig({
            loss: "loss", lr: 0.1, epochs: 3, device: "cpu",
            schedule: { warmup_cosine: { warmupSteps: 1, minLr: 0.01, unit: "epoch" } },
        }));
        const res = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [b], [], cfg));
        // Reference: same warmup_cosine schedule at 2x base lr and 2x minLr -> w1 at 2x lr must equal w2 at 1x lr * (lr_scale=2.0)
        const cfg2x = $.const(NeuralNet.trainConfig({
            loss: "loss", lr: 0.2, epochs: 3, device: "cpu",
            schedule: { warmup_cosine: { warmupSteps: 1, minLr: 0.02, unit: "epoch" } },
        }));
        const res2x = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [b], [], cfg2x));
        const v0 = $.let(res.weights.get("w0").data.get(0n));
        const v1 = $.let(res.weights.get("w1").data.get(0n));
        const v2 = $.let(res.weights.get("w2").data.get(0n));
        const v1At2x = $.let(res2x.weights.get("w1").data.get(0n));
        // w0 stays exact 0; w2 (lr_scale=2.0 under lr=0.1) matches w1 (lr_scale=1.0 under lr=0.2) to 1e-6
        $(Assert.equal(v0, 0.0));
        $(Assert.greater(v1, 0.1));
        $(Assert.greater(v2, v1));
        $(Assert.lessEqual(v2.subtract(v1At2x).abs(), 1e-6));
        // Negative lr_scale is refused
        const bad = $.const(NeuralNet.build($, (_$, g) => {
            const p = g.param("p", [1], { init: "zeros", lrScale: -1.0 });
            return { loss: g.mean(p, 0) };
        }));
        $(Assert.throws(NeuralNet.init(bad, 0n), /lr_scale must not be negative/));
    });

    test("R32 backward: key_sets sparse bias with -inf masking and attention dropout train with finite gradients", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2);
            const ptr = g.input("ptr", 1, "integer");
            const keys = g.input("keys", 1, "integer");
            const bias = g.input("bias", 2);
            const target = g.input("target", 2);
            const q = g.linear(x, 4, 4, { name: "q", bias: false });
            const k = g.linear(x, 4, 4, { name: "k", bias: false });
            const v = g.linear(x, 4, 4, { name: "v", bias: false });
            const a = g.attention(q, k, v, 2, { mask: { key_sets: { ptr, keys } }, bias, dropout: { deterministic: 0.1 } });
            const err = g.sub(a, target);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        }));
        const b = $.let(new Map<string, NnValue>([
            ["x", variant("float", { shape: [3n, 4n], data: new Float64Array([1, 0, -1, 0.5, 0.2, 1, 0.3, -0.4, -0.5, 0.2, 1, 0.1]) })],
            ["ptr", variant("integer", { shape: [4n], data: new BigInt64Array([0n, 2n, 4n, 4n]) })],
            ["keys", variant("integer", { shape: [4n], data: new BigInt64Array([0n, 1n, 0n, 2n]) })],
            // Pair 1 masked on head 0 (-inf), both pairs of query 1 masked on head 1 (-inf), query 2 empty!
            ["bias", variant("float", { shape: [4n, 2n], data: new Float64Array([0.1, 0.2, -Infinity, 0.3, 0.2, -Infinity, -0.1, -Infinity]) })],
            ["target", variant("float", { shape: [3n, 4n], data: new Float64Array([0.5, -0.5, 0.2, 0.1, -0.2, 0.3, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]) })],
        ]), NnBatchType);
        const cfg = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.05, epochs: 8, device: "cpu", seed: 3 }));
        const res = $.let(NeuralNet.train(net, NeuralNet.init(net, 2n), [b], [], cfg));
        $(Assert.less(res.history.get(7n).loss, res.history.get(0n).loss));
        // All weights remain finite (no NaN poisoning from -inf masking!)
        const qMax = $.let(res.weights.get("q.weight").data.map(($, v) => v.abs()).max());
        $(Assert.less(qMax, 100.0));
    });

    test("R33 backward: rms_norm trains cleanly in f32 and bf16", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2), target = g.input("target", 2);
            const h = g.rmsNorm(x, 4, { name: "rn" });
            const err = g.sub(h, target);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        }));
        const b = $.let(new Map([
            ["x", variant("float", { shape: [2n, 4n], data: new Float64Array([1, 2, 3, 4, -1, 0.5, 2, -2]) })],
            ["target", variant("float", { shape: [2n, 4n], data: new Float64Array([2, 2, 2, 2, -2, 0.5, 2, -2]) })],
        ]), NnBatchType);
        for (const precision of ["f32", "bf16"] as const) {
            const cfg = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.1, epochs: 15, precision, device: "cpu" }));
            const res = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [b], [], cfg));
            $(Assert.less(res.history.get(14n).loss, res.history.get(0n).loss));
        }
    });

    test("R34: call.training overrides training mode per call site in nn_train (including under recompute)", $ => {
        // Shared module `blk` applies dropout(p=0.5) inside a residual linear layer.
        // Calling `blk` with `training: false` must behave identically to a no-dropout net during nn_train,
        // even when `blk` is checkpointed with `recompute`.
        const makeNet = (callTraining: boolean | undefined) => NeuralNet.build($, (_$, g) => {
            g.module("blk", (_$, m) => {
                const x = m.input("x", 2);
                const h = m.linear(x, 4, 4, { name: "fc" });
                return { y: m.dropout(h, 0.5) };
            });
            const x = g.input("x", 2), target = g.input("target", 2);
            const y = g.call("blk", { x }, callTraining === undefined ? { prefix: "b" } : { prefix: "b", training: callTraining }).single();
            const err = g.sub(y, target);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        });
        const noDropNet = NeuralNet.build($, (_$, g) => {
            g.module("blk", (_$, m) => {
                const x = m.input("x", 2);
                return { y: m.linear(x, 4, 4, { name: "fc" }) };
            });
            const x = g.input("x", 2), target = g.input("target", 2);
            const y = g.call("blk", { x }, { prefix: "b" }).single();
            const err = g.sub(y, target);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        });
        const b = $.let(new Map([
            ["x", variant("float", { shape: [4n, 4n], data: new Float64Array([1, 2, -1, 0.5, 0.3, -1, 2, 1, -0.5, 1.5, 0.2, -0.7, 2, -0.3, 1, 0.4]) })],
            ["target", variant("float", { shape: [4n, 4n], data: new Float64Array([0.5, -0.5, 1, 0, -1, 0.5, 0, 1, 0.2, 0.3, -0.4, 0.5, -0.1, 0.2, 0.3, -0.2]) })],
        ]), NnBatchType);
        const nFalse = $.const(makeNet(false));
        const nInherit = $.const(makeNet(undefined));
        const nNoDrop = $.const(noDropNet);
        const w0 = $.let(NeuralNet.init(nNoDrop, 7n));
        const cfgPlain = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.05, epochs: 3, seed: 5, device: "cpu" }));
        const cfgRecomp = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.05, epochs: 3, seed: 5, device: "cpu", recompute: ["blk"] }));

        const refRes = $.let(NeuralNet.train(nNoDrop, w0, [b], [], cfgPlain));
        const ovRes = $.let(NeuralNet.train(nFalse, w0, [b], [], cfgPlain));
        const ovRecomp = $.let(NeuralNet.train(nFalse, w0, [b], [], cfgRecomp));
        const inhRes = $.let(NeuralNet.train(nInherit, w0, [b], [], cfgPlain));

        // training: false matches no-dropout exactly (both plain and under recompute)
        const refW = $.let(refRes.weights.get("b.fc.weight").data);
        $(Assert.lessEqual(ovRes.weights.get("b.fc.weight").data.map(($, v, i) => v.subtract(refW.get(i)).abs()).max(), 1e-6));
        $(Assert.lessEqual(ovRecomp.weights.get("b.fc.weight").data.map(($, v, i) => v.subtract(refW.get(i)).abs()).max(), 1e-6));
        // Inherited training mode DID apply dropout so weights diverge from no-dropout
        $(Assert.greater(inhRes.weights.get("b.fc.weight").data.map(($, v, i) => v.subtract(refW.get(i)).abs()).max(), 1e-3));
    });

    test("R35 & R36: loss_weight skips zero-weight batches, select: last keeps final/EMA weights, and metrics reports dict", $ => {
        const net = $.let(regression(false), NetType);
        const w0 = $.let(NeuralNet.init(net, 0n));
        const good1 = $.let(sample([1, 2], [2, 4], 1.0), NnBatchType);
        const skipped = $.let(sample([10, 20], [-100, -200], 0.0), NnBatchType);
        const good2 = $.let(sample([3], [6], 2.0), NnBatchType);
        const cfgWithSkip = $.let(NeuralNet.trainConfig({
            loss: "loss", lossWeight: "w", lr: 0.1, epochs: 3, device: "cpu", seed: 1,
        }), NnTrainConfigType);
        const resSkip = $.let(NeuralNet.train(net, w0, [good1, skipped, good2], [], cfgWithSkip));
        const resOmit = $.let(NeuralNet.train(net, w0, [good1, good2], [], cfgWithSkip));
        // Skipping zero-weight batch is bit-identical to omitting it
        $(Assert.equal(resSkip.weights.get("weight").data, resOmit.weights.get("weight").data));
        $(Assert.equal(resSkip.history.get(2n).loss, resOmit.history.get(2n).loss));

        // All-zero-weight epoch leaves weights untouched and logs loss = 0.0
        const resAllZero = $.let(NeuralNet.train(net, w0, [skipped], [], cfgWithSkip));
        $(Assert.equal(resAllZero.weights.get("weight").data, w0.get("weight").data));
        $(Assert.equal(resAllZero.history.get(0n).loss, 0.0));

        // select: last vs select: best on diverging validation target + metrics dict (weighted, unweighted, zero-weight -> none)
        const valDiverging = $.let(sample([1], [-10], 1.0), NnBatchType); // target -10 while train fits +2 -> val worsens every epoch
        const valZeroW = $.let(sample([1], [-10], 0.0), NnBatchType);
        const baseSelect = {
            loss: "loss",
            validation: "loss",
            metrics: {
                weighted_vsum: { value: "vsum", weight: "w" },
                unweighted_loss: "loss",
                empty_metric: { value: "vsum", weight: "w" },
            },
            lr: 0.1,
            epochs: 5,
            ema: { decay: 0.5, warmup: false },
            device: "cpu" as const,
            seed: 1,
        };
        const resBest = $.let(NeuralNet.train(net, w0, [good1], [valDiverging], $.let(NeuralNet.trainConfig({ ...baseSelect, select: "best" }), NnTrainConfigType)));
        const resLast = $.let(NeuralNet.train(net, w0, [good1], [valDiverging], $.let(NeuralNet.trainConfig({ ...baseSelect, select: "last" }), NnTrainConfigType)));
        $(Assert.equal(resBest.best_epoch, 1n));
        $(Assert.equal(resLast.best_epoch, 5n));
        // Validation was still logged in history for select: last, and its returned weights progressed further toward +2
        $(Assert.greaterEqual(resLast.history.get(4n).validation.unwrap(), 0.0));
        $(Assert.greater(resLast.weights.get("weight").data.get(0n), resBest.weights.get("weight").data.get(0n)));
        // Metrics dict recorded on every epoch; zero total weight yields none
        const hLast = $.let(resLast.history.get(4n));
        $(Assert.greaterEqual(hLast.metrics.get("weighted_vsum").unwrap(), 0.0));
        $(Assert.greaterEqual(hLast.metrics.get("unweighted_loss").unwrap(), 0.0));
        const resZeroMetric = $.let(NeuralNet.train(net, w0, [good1], [valZeroW], $.let(NeuralNet.trainConfig({
            loss: "loss", validation: "loss",
            metrics: { m0: { value: "vsum", weight: "w" } }, lr: 0.1, epochs: 1, device: "cpu",
        }), NnTrainConfigType)));
        $(Assert.equal(resZeroMetric.history.get(0n).metrics.get("m0").match({ some: () => false, none: () => true }), true));
    });

    test("R38: grad_accum_steps averages gradients over micro-batches, flushes partial tail, and skips zero-weight batches", $ => {
        const net = $.let(regression(false), NetType);
        const w0 = $.let(NeuralNet.init(net, 0n));
        const b1 = $.let(sample([1], [2], 1.0), NnBatchType);
        const b2 = $.let(sample([2], [4], 1.0), NnBatchType);
        const b3 = $.let(sample([3], [6], 1.0), NnBatchType);
        const bCombined = $.let(sample([1, 2], [2, 4], 1.0), NnBatchType);
        // On MSE over equal-sized 1-row batches [b1, b2], grad_accum_steps=2 averages their gradients identically to bCombined!
        const cfgAccum = $.let(NeuralNet.trainConfig({ loss: "loss", lr: 0.1, epochs: 1, gradAccumSteps: 2, device: "cpu" }), NnTrainConfigType);
        const cfgSingle = $.let(NeuralNet.trainConfig({ loss: "loss", lr: 0.1, epochs: 1, gradAccumSteps: 1, device: "cpu" }), NnTrainConfigType);
        const rAccum = $.let(NeuralNet.train(net, w0, [b1, b2], [], cfgAccum));
        const rComb = $.let(NeuralNet.train(net, w0, [bCombined], [], cfgSingle));
        $(Assert.lessEqual(rAccum.weights.get("weight").data.get(0n).subtract(rComb.weights.get("weight").data.get(0n)).abs(), 1e-6));
        // Partial remainder flush: 3 batches with grad_accum_steps=2 performs 2 optimiser steps (2 + 1 remainder)
        const rRem = $.let(NeuralNet.train(net, w0, [b1, b2, b3], [], cfgAccum));
        $(Assert.greater(rRem.weights.get("weight").data.get(0n), rAccum.weights.get("weight").data.get(0n)));
        // Zero-weight batch with lossWeight="w" is skipped during accumulation and matches [b1, b2] alone
        const bZero = $.let(sample([100], [-1000], 0.0), NnBatchType);
        const cfgAccumW = $.let(NeuralNet.trainConfig({ loss: "loss", lossWeight: "w", lr: 0.1, epochs: 1, gradAccumSteps: 2, device: "cpu" }), NnTrainConfigType);
        const rWithZero = $.let(NeuralNet.train(net, w0, [b1, bZero, b2], [], cfgAccumW));
        $(Assert.lessEqual(rWithZero.weights.get("weight").data.get(0n).subtract(rComb.weights.get("weight").data.get(0n)).abs(), 1e-6));
        // Refusal on grad_accum_steps < 1
        const badCfg = $.let(NeuralNet.trainConfig({ loss: "loss", lr: 0.1, epochs: 1, gradAccumSteps: 0, device: "cpu" }), NnTrainConfigType);
        $(Assert.throws(NeuralNet.train(net, w0, [b1], [], badCfg), /grad_accum_steps must be at least 1/));
    });

    test("R39: reduce_on_plateau halves the learning rate after patience epochs without validation improvement", $ => {
        const net = $.let(regression(false), NetType);
        const w0 = $.let(NeuralNet.init(net, 0n));
        const tr = $.let(sample([1, 2], [2, 4], 1.0), NnBatchType);
        // Validation target -10 worsens every epoch -> plateau triggers after patience=2 bad epochs!
        const va = $.let(sample([1], [-10], 1.0), NnBatchType);
        const cfg = $.let(NeuralNet.trainConfig({
            loss: "loss", validation: "loss", lr: 0.1, epochs: 7, select: "last", device: "cpu",
            schedule: { reduce_on_plateau: { factor: 0.5, patience: 2, minLr: 0.03, threshold: 0.0 } },
        }), NnTrainConfigType);
        const res = $.let(NeuralNet.train(net, w0, [tr], [va], cfg));
        // Epoch 1 sets best -> lr=0.1; epoch 2 bad=1 -> lr=0.1; epoch 3 bad=2 -> decays after epoch 3 -> epoch 4 lr=0.05;
        // epoch 4 bad=1 -> 0.05; epoch 5 bad=2 -> decays to max(0.025, 0.03)=0.03 -> epoch 6 lr=0.03!
        $(Assert.lessEqual(res.history.get(0n).learning_rate.subtract(0.1).abs(), 1e-9));
        $(Assert.lessEqual(res.history.get(2n).learning_rate.subtract(0.1).abs(), 1e-9));
        $(Assert.lessEqual(res.history.get(3n).learning_rate.subtract(0.05).abs(), 1e-9));
        $(Assert.lessEqual(res.history.get(5n).learning_rate.subtract(0.03).abs(), 1e-9));
        // Refusal on invalid factor
        const badCfg = $.let(NeuralNet.trainConfig({
            loss: "loss", lr: 0.1, epochs: 1, device: "cpu",
            schedule: { reduce_on_plateau: { factor: 1.5, patience: 1 } },
        }), NnTrainConfigType);
        $(Assert.throws(NeuralNet.train(net, w0, [tr], [], badCfg), /reduce_on_plateau factor must be in \(0, 1\)/));
    });

    test("R42 backward: scatter_update propagates gradients into untouched target rows and overwritten values", $ => {
        // target parameter [3] initialized to 0; values parameter [1] initialized to 0;
        // scatter_update overwrites index [1] with values; loss = mean((out - [1, 5, 3])^2).
        // After training, target[0] -> 1, target[2] -> 3, target[1] STAYS 0 (overwritten, zero grad!), values[0] -> 5!
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const idx = g.input("idx", 1, "integer");
            const goal = g.input("goal", 1);
            const tgt = g.param("tgt", [3], { init: "zeros", decay: 0.0 });
            const vals = g.param("vals", [1], { init: "zeros", decay: 0.0 });
            const out = g.scatterUpdate(tgt, idx, vals);
            const err = g.sub(out, goal);
            return { loss: g.mean(g.mul(err, err), 0) };
        }));
        const b = $.let(new Map<string, NnValue>([
            ["idx", variant("integer", { shape: [1n], data: new BigInt64Array([1n]) })],
            ["goal", variant("float", { shape: [3n], data: new Float64Array([1.0, 5.0, 3.0]) })],
        ]), NnBatchType);
        const cfg = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.5, epochs: 40, device: "cpu" }));
        const res = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [b], [], cfg));
        const tgt = $.let(res.weights.get("tgt").data);
        const vals = $.let(res.weights.get("vals").data);
        $(Assert.less(tgt.get(0n).subtract(1.0).abs(), 0.2));
        $(Assert.equal(tgt.get(1n), 0.0));
        $(Assert.less(tgt.get(2n).subtract(3.0).abs(), 0.2));
        $(Assert.less(vals.get(0n).subtract(5.0).abs(), 0.3));
    });

    test("R43 training + recompute: call.precision: f32 trains accurately inside bf16 nn_train", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            g.module("head", (_$, m) => {
                const x = m.input("x", 2);
                return { y: m.linear(x, 2, 1, { name: "fc" }) };
            });
            const x = g.input("x", 2), target = g.input("target", 2);
            const y = g.call("head", { x }, { prefix: "h", precision: "f32" }).single();
            const err = g.sub(y, target);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        }));
        const b = $.let(new Map([
            ["x", variant("float", { shape: [3n, 2n], data: new Float64Array([1, 0, 0, 1, 1, 1]) })],
            ["target", variant("float", { shape: [3n, 1n], data: new Float64Array([2, 3, 5]) })],
        ]), NnBatchType);
        const w0 = $.let(NeuralNet.init(net, 4n));
        const cfgBf = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.1, epochs: 10, precision: "bf16", recompute: ["head"], device: "cpu" }));
        const cfgF32 = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.1, epochs: 10, precision: "f32", device: "cpu" }));
        const rBf = $.let(NeuralNet.train(net, w0, [b], [], cfgBf));
        const rF32 = $.let(NeuralNet.train(net, w0, [b], [], cfgF32));
        // Because `head` runs under call.precision: f32, its trained weights match pure f32!
        const wF = $.let(rF32.weights.get("h.fc.weight").data);
        $(Assert.lessEqual(rBf.weights.get("h.fc.weight").data.map(($, v, i) => v.subtract(wF.get(i)).abs()).max(), 1e-5));
    });

    test("R44 backward & log1mexp double-where backward fix: finite gradients across (-1e-10..-50) in f32 & f64", $ => {
        // Test log1mexp backward across the -log(2) boundary and extreme tails (where naive where gave 0*inf = NaN!)
        const netLog1m = $.const(NeuralNet.build($, (_$, g) => {
            const x32 = g.input("x32", 1);
            const x64 = g.input("x64", 1, "float64");
            const seg = g.input("seg", 1, "integer");
            const p32 = g.param("p32", [4], { init: "zeros", decay: 0.0 });
            const p64 = g.param("p64", [5], { init: "zeros", decay: 0.0 });
            const l32 = g.log1mexp(g.add(x32, p32));
            const a64 = g.add(x64, g.cast(p64, "float64"));
            const l64 = g.log1mexp(a64);
            const s64 = g.segmentLogSoftmax(a64, seg);
            const tot64 = g.cast(g.add(g.mean(l64, 0), g.mean(s64, 0)), "float");
            const loss = g.add(g.mean(l32, 0), tot64);
            return { loss };
        }));
        const b = $.let(new Map<string, NnValue>([
            ["x32", variant("float", { shape: [4n], data: new Float64Array([-1e-6, -0.5, -1.0, -50.0]) })],
            ["x64", variant("float64", { shape: [5n], data: new Float64Array([-1e-10, -1e-6, -0.5, -1.0, -50.0]) })],
            ["seg", variant("integer", { shape: [5n], data: new BigInt64Array([0n, 0n, 1n, 1n, 1n]) })],
        ]), NnBatchType);
        const cfg = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 1e-3, epochs: 2, device: "cpu" }));
        const res = $.let(NeuralNet.train(netLog1m, NeuralNet.init(netLog1m, 0n), [b], [], cfg));
        // Every updated parameter element must be finite (no NaN!) and non-zero (gradient actually flowed!)
        const p32 = $.let(res.weights.get("p32").data);
        const p64 = $.let(res.weights.get("p64").data);
        // Check finiteness via comparison (NaN fails < 10.0)
        $(Assert.less(p32.map(($, v) => v.abs()).max(), 10.0));
        $(Assert.less(p64.map(($, v) => v.abs()).max(), 10.0));
        $(Assert.greater(p32.map(($, v) => v.abs()).min(), 0.0));
        $(Assert.greater(p64.map(($, v) => v.abs()).min(), 0.0));
    });

    test("hardened: clip_norm affects multi-step AdamW updates, R32 sparse attention backward matches dense, and log1mexp gradient sign/magnitude", $ => {
        // 1. clip_norm under AdamW: batch 1 has huge gradient (~-2000), batch 2 has small opposite gradient (+2).
        const regNet = $.let(regression(false), NetType);
        const wReg = $.let(NeuralNet.init(regNet, 0n));
        const hugeBatch = $.let(sample([10], [100], 1.0), NnBatchType);
        const smallRevBatch = $.let(sample([1], [-1], 1.0), NnBatchType);
        const rUnclipped = $.let(NeuralNet.train(regNet, wReg, [hugeBatch, smallRevBatch], [], $.const(NeuralNet.trainConfig({
            loss: "loss", lr: 0.1, epochs: 1, device: "cpu",
        }))));
        const rClipped = $.let(NeuralNet.train(regNet, wReg, [hugeBatch, smallRevBatch], [], $.const(NeuralNet.trainConfig({
            loss: "loss", lr: 0.1, epochs: 1, clipNorm: 1.0, device: "cpu",
        }))));
        const wUnclip = $.let(rUnclipped.weights.get("weight").data.get(0n));
        const wClip = $.let(rClipped.weights.get("weight").data.get(0n));
        $(Assert.greater(wUnclip.subtract(wClip).abs(), 0.01));

        // 2. R32 sparse key_sets attention backward matches dense masked attention on learnable Q/K projections
        const Tq = 3, Tk = 3, d = 4, heads = 2;
        const ptr = [0n, 2n, 3n, 5n];
        const keys = [0n, 1n, 2n, 0n, 2n];
        const sparseBias = [0.2, -0.1, 0.3, 0.0, -0.2];
        const denseBias = [
            0.2, -0.1, -Infinity,
            -Infinity, -Infinity, 0.3,
            0.0, -Infinity, -0.2,
        ];
        const sparseAttn = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2), goal = g.input("goal", 2);
            const ptrI = g.input("ptr", 1, "integer"), keysI = g.input("keys", 1, "integer"), biasI = g.input("bias", 2);
            const q = g.linear(x, d, d, { name: "q", bias: false });
            const k = g.linear(x, d, d, { name: "k", bias: false });
            const y = g.attention(q, k, x, heads, { mask: { key_sets: { ptr: ptrI, keys: keysI } }, bias: biasI });
            const err = g.sub(y, goal);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        }));
        const denseAttn = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2), goal = g.input("goal", 2), biasI = g.input("bias", 3);
            const q = g.linear(x, d, d, { name: "q", bias: false });
            const k = g.linear(x, d, d, { name: "k", bias: false });
            const y = g.attention(q, k, x, heads, { bias: biasI });
            const err = g.sub(y, goal);
            return { loss: g.mean(g.reshape(g.mul(err, err), [-1]), 0) };
        }));
        const wAttn = $.let(NeuralNet.init(sparseAttn, 11n));
        const xData = new Float64Array([0.5, -0.3, 0.8, 0.2, -0.4, 0.7, 0.1, -0.6, 0.3, 0.9, -0.5, 0.4]);
        const gData = new Float64Array([1.0, 0.0, -1.0, 0.5, 0.2, -0.8, 0.4, 0.1, -0.3, 0.6, 0.2, -0.7]);
        const bSparse = $.let(new Map<string, NnValue>([
            ["x", variant("float", { shape: [BigInt(Tq), BigInt(d)], data: xData })],
            ["goal", variant("float", { shape: [BigInt(Tq), BigInt(d)], data: gData })],
            ["ptr", variant("integer", { shape: [BigInt(ptr.length)], data: new BigInt64Array(ptr) })],
            ["keys", variant("integer", { shape: [BigInt(keys.length)], data: new BigInt64Array(keys) })],
            ["bias", variant("float", { shape: [BigInt(sparseBias.length), 1n], data: new Float64Array(sparseBias) })],
        ]), NnBatchType);
        const bDense = $.let(new Map<string, NnValue>([
            ["x", variant("float", { shape: [BigInt(Tq), BigInt(d)], data: xData })],
            ["goal", variant("float", { shape: [BigInt(Tq), BigInt(d)], data: gData })],
            ["bias", variant("float", { shape: [1n, BigInt(Tq), BigInt(Tk)], data: new Float64Array(denseBias) })],
        ]), NnBatchType);
        const attnCfg = $.const(NeuralNet.trainConfig({ loss: "loss", lr: 0.05, epochs: 3, device: "cpu" }));
        const rSparse = $.let(NeuralNet.train(sparseAttn, wAttn, [bSparse], [], attnCfg));
        const rDense = $.let(NeuralNet.train(denseAttn, wAttn, [bDense], [], attnCfg));
        // Both q.weight and k.weight moved from init and match dense backward to 1e-5
        for (const wName of ["q.weight", "k.weight"] as const) {
            const ws = $.let(rSparse.weights.get(wName).data);
            const wd = $.let(rDense.weights.get(wName).data);
            const wi = $.let(wAttn.get(wName).data);
            $(Assert.greater(ws.map(($, v, i) => v.subtract(wi.get(i)).abs()).max(), 1e-4));
            $(Assert.lessEqual(ws.map(($, v, i) => v.subtract(wd.get(i)).abs()).max(), 1e-5));
        }

        // 3. R44 log1mexp gradient sign & relative magnitude
        const signNet = $.const(NeuralNet.build($, (_$, g) => {
            const a = g.input("a", 0), bIn = g.input("b", 0);
            const p = g.param("p", [], { init: "zeros", decay: 0.0 });
            const q = g.param("q", [], { init: "zeros", decay: 0.0 });
            const lp = g.add(g.log1mexp(g.add(a, p)), g.log1mexp(g.sub(bIn, p)));
            const lq = g.add(g.log1mexp(g.add(bIn, q)), g.log1mexp(g.sub(a, q)));
            return { loss: g.add(lp, lq) };
        }));
        const bSign = $.let(new Map<string, NnValue>([
            ["a", variant("float", { shape: [], data: new Float64Array([-0.2]) })],
            ["b", variant("float", { shape: [], data: new Float64Array([-3.0]) })],
        ]), NnBatchType);
        const rSign = $.let(NeuralNet.train(signNet, NeuralNet.init(signNet, 0n), [bSign], [], $.const(NeuralNet.trainConfig({
            loss: "loss", lr: 0.01, epochs: 1, device: "cpu",
        }))));
        $(Assert.greater(rSign.weights.get("p").data.get(0n), 0.005));
        $(Assert.less(rSign.weights.get("q").data.get(0n), -0.005));
    });

    test("call(prefix='') trains flat top-level module weights with typed trainConfig East expressions", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            g.module("model", (_$, m) => {
                const x = m.input("x", 2n);
                return { pred: x.linear(1n, 1n, { name: "encoder.0", bias: false, init: { constant: 0.1 } }) };
            });
            const x = g.input("x", 2n);
            const target = g.input("target", 2n);
            const pred = g.call("model", { x }).out("pred");
            const err = pred.sub(target);
            return { loss: err.mul(err).reshape([-1n]).mean(0n), pred };
        }));
        const dev = $.const(East.inCase(NnDeviceType, "cpu", null));
        const prec = $.const(East.inCase(NnPrecisionType, "f32", null));
        const clip = $.const(East.inCase(OptionType(FloatType), "some", 5.0));
        const cfg = $.const(NeuralNet.trainConfig({
            loss: "loss",
            lr: 0.1,
            epochs: 40n,
            device: dev,
            precision: prec,
            clipNorm: clip,
        }));
        const b = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Matrix.fromArray([[1.0], [2.0], [3.0]]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[3.0], [6.0], [9.0]]))],
        ]), NnBatchType);
        const w0 = $.const(NeuralNet.init(net, 0n));
        $(Assert.equal(w0.has("encoder.0.weight"), true));
        $(Assert.equal(w0.has(".encoder.0.weight"), false));
        const res = $.const(NeuralNet.train(net, w0, [b], [], cfg));
        $(Assert.less(res.history.get(39n).loss, res.history.get(0n).loss));
        $(Assert.less(res.weights.get("encoder.0.weight").data.get(0n).subtract(3.0).abs(), 0.5));
    });

    test("frozen trainable=false parameters are bit-identical after nn_train with EMA warmup (#1972)", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const ids = g.input("ids", 1n, "integer");
            const target = g.input("target", 2n);
            const h = g.embedding(ids, 8n, 4n, { name: "frozen", trainable: false, init: { normal: 0.7 } });
            const pred = h.linear(4n, 2n, { name: "head", bias: true });
            const err = pred.sub(target);
            return { loss: err.mul(err).reshape([-1n]).mean(0n), pred };
        }));
        const w0 = $.const(NeuralNet.init(net, 1972n));
        const b = $.const(new Map([
            ["ids", NeuralNet.packInt(East.Vector.fromArray([0n, 3n, 5n, 7n]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[1.0, -0.5], [0.25, 0.75], [-1.0, 0.5], [0.5, -0.25]]))],
        ]), NnBatchType);
        const cfg = $.const(NeuralNet.trainConfig({
            loss: "loss",
            lr: 0.05,
            epochs: 20n,
            device: "cpu",
            ema: { decay: 0.99, warmup: true },
        }));
        const res = $.const(NeuralNet.train(net, w0, [b], [], cfg));
        const initFrozen = $.const(w0.get("frozen.weight").data);
        const trainedFrozen = $.const(res.weights.get("frozen.weight").data);
        $(Assert.equal(trainedFrozen, initFrozen));
        // Trainable linear layer actually moved
        const initHead = $.const(w0.get("head.weight").data);
        const trainedHead = $.const(res.weights.get("head.weight").data);
        $(Assert.greater(trainedHead.map(($, v, i) => v.subtract(initHead.get(i)).abs()).max(), 1e-3));
    });

    test("multi-tensor AdamW/clip/EMA preserves dead trainable & frozen params and ignores extra batch keys (#1977)", $ => {
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            const target = g.input("target", 2n);
            const valOnly = g.input("val_only", 2n);
            const dead = g.param("dead", [2n], { init: { constant: 1.75 }, trainable: true, decay: 1.0, lrScale: 1.0 });
            const frozen = g.param("frozen", [2n], { init: { constant: -0.625 }, trainable: false });
            const w1 = g.param("w1", [4n, 2n], { init: "xavier_uniform", decay: 0.5, lrScale: 2.0 });
            const b1 = g.param("b1", [4n], { init: "zeros", decay: 0.0, lrScale: 0.5 });
            const h = g.linearOp(x, w1, b1).silu().dropout(0.2);
            const pred = h.linear(4n, 2n, { name: "out" }).add(frozen);
            const err = pred.sub(target);
            const loss = err.mul(err).reshape([-1n]).mean(0n);
            const valLoss = pred.sub(valOnly).mul(pred.sub(valOnly)).reshape([-1n]).mean(0n).add(dead.sum(0n).mul(g.constant(0.0)));
            return { loss, val_loss: valLoss };
        }));
        const w0 = $.const(NeuralNet.init(net, 1977n));
        const bBase = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Matrix.fromArray([[1.0, -0.5], [0.25, 0.75], [-0.5, 1.25], [0.5, -1.0]]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[0.5, -0.25], [-0.5, 0.75], [1.0, 0.0], [-0.25, 0.5]]))],
            ["val_only", NeuralNet.packFloat(East.Matrix.fromArray([[0.5, -0.25], [-0.5, 0.75], [1.0, 0.0], [-0.25, 0.5]]))],
        ]), NnBatchType);
        const bFat = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Matrix.fromArray([[1.0, -0.5], [0.25, 0.75], [-0.5, 1.25], [0.5, -1.0]]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[0.5, -0.25], [-0.5, 0.75], [1.0, 0.0], [-0.25, 0.5]]))],
            ["val_only", NeuralNet.packFloat(East.Matrix.fromArray([[0.5, -0.25], [-0.5, 0.75], [1.0, 0.0], [-0.25, 0.5]]))],
            ["extra_a", NeuralNet.packFloat(East.Vector.fromArray([10.0, 20.0, 30.0, 40.0]))],
            ["extra_b", NeuralNet.packInt(East.Vector.fromArray([1n, 2n, 3n]))],
        ]), NnBatchType);
        const cfg = $.const(NeuralNet.trainConfig({
            loss: "loss",
            validation: { value: "val_loss" },
            lr: 0.05,
            weightDecay: 0.05,
            epochs: 4n,
            gradAccumSteps: 2n,
            clipNorm: 0.5,
            ema: { decay: 0.9, warmup: true },
            select: "last",
            device: "cpu",
            seed: 1977n,
        }));
        const resBase = $.const(NeuralNet.train(net, w0, [bBase, bBase, bBase], [bBase], cfg));
        const resFat = $.const(NeuralNet.train(net, w0, [bFat, bFat, bFat], [bFat], cfg));
        // Dead trainable param (no grad) and frozen param stay bit-identical; extra batch keys produce bit-identical weights
        $(Assert.equal(resBase.weights.get("dead").data, w0.get("dead").data));
        $(Assert.equal(resBase.weights.get("frozen").data, w0.get("frozen").data));
        $(Assert.equal(resFat.weights.get("w1").data, resBase.weights.get("w1").data));
        $(Assert.equal(resFat.weights.get("out.weight").data, resBase.weights.get("out.weight").data));
        $(Assert.greater(
            resBase.weights.get("w1").data.map(($, v, i) => v.subtract(w0.get("w1").data.get(i)).abs()).max(),
            1e-3,
        ));
    });
}, { exportOnly: true });
