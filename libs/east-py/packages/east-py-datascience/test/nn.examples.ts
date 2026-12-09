/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, BooleanType, DictType, StringType, variant, example } from "@elaraai/east";
import { NeuralNet } from "@elaraai/east-py-datascience";

export const nnInit = example({
    keywords: ["neural network", "nn_init", "NeuralNet", "init", "weights", "xavier", "parameters", "NetType", "build"],
    description: "Build a linear layer with NeuralNet.build and draw its seeded weights with NeuralNet.init",
    fn: East.function([], BooleanType, ($) => {
        // y = x·Wᵀ + b over two features into three: NeuralNet.build emits a plain NetType value,
        // auto-declaring fc_weight (Xavier-uniform, decay 1) and fc_bias (zeros, decay 0).
        const net = $.let(NeuralNet.build(g => {
            const x = g.input("x", 2);
            return { y: g.linear(x, 2, 3, { name: "fc" }) };
        }), NeuralNet.Types.NetType);

        const weights = $.let(NeuralNet.init(net, 7n));

        // the bias is its three zeros; the weight has its six draws, each within the Xavier bound √(6/5)
        const w = $.let(weights.get("fc_weight"));
        const b = $.let(weights.get("fc_bias"));
        return b.data.sum().equal(0.0)
            .and(() => w.data.length().equal(6n))
            .and(() => w.data.map(($, v) => v.abs()).max().lessEqual(1.0954451150103321));
    }),
    inputs: [],
    returns: true,
});

export const nnRun = example({
    keywords: ["neural network", "nn_run", "NeuralNet", "run", "inference", "MLP", "relu", "linear", "batch", "build", "runConfig"],
    description: "Build and run a two-layer perceptron on a batch with NeuralNet.build and NeuralNet.runConfig",
    fn: East.function([], BooleanType, ($) => {
        // h = relu(x·W₁ᵀ + b₁), y = h·W₂ᵀ + b₂: two inputs, two hidden units, one output
        const net = $.let(NeuralNet.build(g => {
            const x = g.input("x", 2);
            const h = g.relu(g.linear(x, 2, 2, { name: "l1" }));
            const y = g.linear(h, 2, 1, { name: "l2" });
            return { y, hidden: h };
        }), NeuralNet.Types.NetType);

        // The weights are data too: here the identity, a bias of [0, -1], and a sum
        const weights = $.let(new Map([
            ["l1_weight", { shape: [2n, 2n], data: new Float64Array([1.0, 0.0, 0.0, 1.0]) }],
            ["l1_bias", { shape: [2n], data: new Float64Array([0.0, -1.0]) }],
            ["l2_weight", { shape: [1n, 2n], data: new Float64Array([1.0, 1.0]) }],
            ["l2_bias", { shape: [1n], data: new Float64Array([0.5]) }],
        ]), NeuralNet.Types.NnWeightsType);

        const batch = $.let(new Map([
            ["x", variant("float", { shape: [2n, 2n], data: new Float64Array([1.0, 2.0, 3.0, 4.0]) })],
        ]), NeuralNet.Types.NnBatchType);
        const config = $.let(NeuralNet.runConfig({ device: "cpu" }), NeuralNet.Types.NnRunConfigType);

        // only the nodes "y" needs are evaluated
        const out = $.let(NeuralNet.run(net, weights, batch, ["y"], config));
        const y = $.let(out.get("y").unwrap("float"));

        // rows [1, 2] → relu([1, 1]) → 2.5; [3, 4] → relu([3, 3]) → 6.5
        return y.data.get(0n).equal(2.5).and(() => y.data.get(1n).equal(6.5));
    }),
    inputs: [],
    returns: true,
});

export const nnTrain = example({
    keywords: ["neural network", "nn_train", "NeuralNet", "train", "AdamW", "loss", "history", "fit", "build", "trainConfig"],
    description: "Build and train a network with NeuralNet.build and NeuralNet.trainConfig: fit y = 2x by least squares",
    fn: East.function([], BooleanType, ($) => {
        // One weight, no bias: pred = x·w, the loss its mean squared error against the target.
        const net = $.let(NeuralNet.build(g => {
            const x = g.input("x", 2);
            const target = g.input("target", 2);
            const pred = g.linear(x, 1, 1, { name: "scale", bias: false, init: { constant: 0.1 } });
            const err = g.sub(pred, target);
            const loss = g.mean(g.reshape(g.mul(err, err), [-1]), 0);
            return { loss, pred };
        }), NeuralNet.Types.NetType);

        const batch = $.let(new Map([
            ["x", variant("float", { shape: [3n, 1n], data: new Float64Array([1.0, 2.0, 3.0]) })],
            ["target", variant("float", { shape: [3n, 1n], data: new Float64Array([2.0, 4.0, 6.0]) })],
        ]), NeuralNet.Types.NnBatchType);

        const config = $.let(NeuralNet.trainConfig({
            loss: "loss",
            lr: 0.05,
            epochs: 60,
            device: "cpu",
        }), NeuralNet.Types.NnTrainConfigType);

        const result = $.let(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [], config));

        // sixty epochs, the loss falling, the weight approaching 2
        const first = $.let(result.history.get(0n).loss);
        const last = $.let(result.history.get(59n).loss);
        const w = $.let(result.weights.get("scale_weight").data.get(0n));
        return result.history.length().equal(60n)
            .and(() => last.less(first))
            .and(() => w.subtract(2.0).abs().less(0.3));
    }),
    inputs: [],
    returns: true,
});

export const nnModularTrain = example({
    keywords: [
        "neural network", "NeuralNet", "build", "module", "rms_norm", "metrics",
        "lr_scale", "grad_accum_steps", "trainConfig", "select",
    ],
    description: "Build a modular residual RMSNorm block with per-parameter lrScale, gradient accumulation, and extra validation metrics",
    fn: East.function([], BooleanType, ($) => {
        const net = $.let(NeuralNet.build(g => {
            g.module("block", m => {
                const x = m.input("x", 2);
                const h = m.rmsNorm(x, 4, { name: "norm" });
                const proj = m.linear(m.silu(m.linear(h, 4, 4, { name: "up" })), 4, 4, { name: "down" });
                return { y: m.add(x, proj) };
            });

            const x = g.input("x", 2);
            const target = g.input("target", 2);
            const h = g.call("block", "b0", { x }, { precision: "f32" }).name;
            const pred = g.linear(h, 4, 1, { name: "head", lrScale: 2.0 });
            const err = g.sub(pred, target);
            const sq = g.reshape(g.mul(err, err), [-1]);
            const loss = g.mean(sq, 0);
            const mae = g.mean(g.reshape(g.abs(err), [-1]), 0);
            return { loss, mae, pred };
        }), NeuralNet.Types.NetType);

        const b1 = $.let(new Map([
            ["x", variant("float", { shape: [2n, 4n], data: new Float64Array([1, 0, -1, 0.5, 0, 1, 0.5, -1]) })],
            ["target", variant("float", { shape: [2n, 1n], data: new Float64Array([1.0, -1.0]) })],
        ]), NeuralNet.Types.NnBatchType);
        const b2 = $.let(new Map([
            ["x", variant("float", { shape: [2n, 4n], data: new Float64Array([0.5, -0.5, 1, 0, -1, 0.5, 0, 1]) })],
            ["target", variant("float", { shape: [2n, 1n], data: new Float64Array([0.5, -0.5]) })],
        ]), NeuralNet.Types.NnBatchType);

        const cfg = $.let(NeuralNet.trainConfig({
            loss: "loss",
            validation: "loss",
            metrics: { mae: "mae" },
            lr: 0.02,
            epochs: 10,
            gradAccumSteps: 2,
            select: "best",
            device: "cpu",
        }), NeuralNet.Types.NnTrainConfigType);

        const result = $.let(NeuralNet.train(net, NeuralNet.init(net, 3n), [b1, b2], [b1], cfg));
        const last = $.let(result.history.get(9n));
        const first = $.let(result.history.get(0n));
        return last.loss.less(first.loss)
            .and(() => last.metrics.get("mae").match({
                some: ($, v) => v.greaterEqual(0.0),
                none: () => East.value(false),
            }));
    }),
    inputs: [],
    returns: true,
});

export const nnTorchStateDict = example({
    keywords: ["neural network", "nn_export_torch", "nn_import_torch", "NeuralNet", "torch", "state dict", "weights", "exchange"],
    description: "Write a network's weights as a torch state dict and read them back: float32 tensors under torch's names, exact once at that precision",
    fn: East.function([], BooleanType, ($) => {
        // One linear layer; torch names its parameters `0.weight` and `0.bias`.
        const net = $.let(NeuralNet.build(g => {
            const x = g.input("x", 2);
            return { y: g.linear(x, 2, 3, { name: "fc" }) };
        }), NeuralNet.Types.NetType);
        const weights = $.let(NeuralNet.init(net, 7n));
        // weight name → torch name; the blob is torch.save's bytes, which torch.load reads
        const names = $.let(new Map([["fc_weight", "0.weight"], ["fc_bias", "0.bias"]]), DictType(StringType, StringType));
        const blob = $.let(NeuralNet.exportTorch(weights, names));
        const once = $.let(NeuralNet.importTorch(blob, names));
        // the state dict holds float32 tensors: the init's f64 weights come back at that precision
        // (within 1e-7 relative), and a round trip of a float32 weight is exact
        const w = $.let(weights.get("fc_weight").data);
        const rounding = $.let(once.get("fc_weight").data.map(($, v, i) => v.subtract(w.get(i)).abs().divide(w.get(i).abs().add(1e-30))).max());
        const twice = $.let(NeuralNet.importTorch(NeuralNet.exportTorch(once, names), names));
        const exact = $.let(twice.get("fc_weight").data.map(($, v, i) => v.subtract(once.get("fc_weight").data.get(i)).abs()).max());
        return rounding.less(1e-7).and(() => exact.equal(0.0)).and(() => once.get("fc_bias").shape.equal(weights.get("fc_bias").shape));
    }),
    inputs: [],
    returns: true,
});
