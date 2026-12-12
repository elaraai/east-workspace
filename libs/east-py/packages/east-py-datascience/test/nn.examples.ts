/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, ArrayType, BooleanType, DictType, FloatType, IntegerType, MatrixType, StringType, example } from "@elaraai/east";
import { NeuralNet } from "@elaraai/east-py-datascience";

export const nnInit = example({
    keywords: ["neural network", "nn_init", "NeuralNet", "init", "weights", "xavier", "parameters", "NetType", "build", "builder"],
    description: "Build a linear layer with NeuralNet.build and draw its seeded weights with NeuralNet.init",
    fn: East.function([], BooleanType, ($) => {
        // y = x·Wᵀ + b over two features into three: NeuralNet.build emits a NetType in East IR,
        // auto-declaring PyTorch-compatible dot-separated fc.weight (Xavier-uniform, decay 1) and fc.bias (zeros, decay 0).
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            return { y: x.linear(2n, 3n, { name: "fc" }) };
        }));

        const weights = $.const(NeuralNet.init(net, 7n));

        // the bias is its three zeros; the weight has its six draws, each within the Xavier bound √(6/5)
        const w = $.const(weights.get("fc.weight"));
        const b = $.const(weights.get("fc.bias"));
        return b.data.sum().equal(0.0)
            .and(() => w.data.length().equal(6n))
            .and(() => w.data.map(($, v) => v.abs()).max().lessEqual(1.0954451150103321));
    }),
    inputs: [],
    returns: true,
});

export const nnRun = example({
    keywords: ["neural network", "nn_run", "NeuralNet", "run", "inference", "MLP", "relu", "linear", "batch", "build", "runConfig", "packFloat", "unwrapFloatMatrix"],
    description: "Build and run a two-layer perceptron on a batch with NeuralNet.build, packFloat, unwrapFloatMatrix, and runConfig",
    fn: East.function([], BooleanType, ($) => {
        // h = relu(x·W₁ᵀ + b₁), y = h·W₂ᵀ + b₂: two inputs, two hidden units, one output
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            const h = x.linear(2n, 2n, { name: "l1" }).relu();
            const y = h.linear(2n, 1n, { name: "l2" });
            return { y, hidden: h };
        }));

        // The weights are data too: here the identity, a bias of [0, -1], and a sum
        const weights = $.const(new Map([
            ["l1.weight", { shape: [2n, 2n], data: new Float64Array([1.0, 0.0, 0.0, 1.0]) }],
            ["l1.bias", { shape: [2n], data: new Float64Array([0.0, -1.0]) }],
            ["l2.weight", { shape: [1n, 2n], data: new Float64Array([1.0, 1.0]) }],
            ["l2.bias", { shape: [1n], data: new Float64Array([0.5]) }],
        ]), NeuralNet.Types.NnWeightsType);

        const xMat = $.const(East.Matrix.fromArray([[1.0, 2.0], [3.0, 4.0]]));
        const batch = $.const(new Map([
            ["x", NeuralNet.packFloat(xMat)],
        ]), NeuralNet.Types.NnBatchType);
        const config = $.const(NeuralNet.runConfig({ device: "cpu" }));

        // only the nodes "y" needs are evaluated
        const out = $.const(NeuralNet.run(net, weights, batch, ["y"], config));
        const y = $.const(NeuralNet.unwrapFloatMatrix(out.get("y")));

        // rows [1, 2] → relu([1, 1]) → 2.5; [3, 4] → relu([3, 3]) → 6.5
        return y.get(0n, 0n).equal(2.5).and(() => y.get(1n, 0n).equal(6.5));
    }),
    inputs: [],
    returns: true,
});

export const nnDynamicBuilder = example({
    keywords: ["neural network", "NeuralNet", "builder", "dynamic", "while", "if", "concat", "call", "prefix", "embedding", "packInt", "unwrapFloatVector"],
    description: "Construct a dynamic-depth network inside an East function using NeuralNet.builder, $.while, dynamic concat, and prefix='' call",
    fn: East.function([ArrayType(IntegerType)], BooleanType, ($, dims) => {
        const g = NeuralNet.builder($);
        const x = g.input("x", 2n);
        const h = g.let(x);
        const skips = $.const([], ArrayType(StringType));
        const i = $.let(0n);
        const n = $.const(dims.size().subtract(1n));

        $.while(i.less(n), ($) => {
            const inD = $.const(dims.get(i));
            const outD = $.const(dims.get(i.add(1n)));
            const lg = g.at($);
            const nxt = lg.linear(h, inD, outD, { name: East.str`layers.${i}` }).silu();
            $(skips.pushLast(nxt.name));
            $.assign(h.name, nxt.name);
            $.assign(i, i.add(1n));
        });

        const cat = g.concat(skips, -1n);
        g.module("head", (_$, sub) => {
            const inp = sub.input("x", 2n);
            return { out: inp.linear(dims.get(n), 2n, { name: "out" }) };
        });
        // prefix defaults to "" so head's parameters resolve directly as "out.weight" / "out.bias"
        const res = g.call("head", { x: h });
        const net = $.const(g.build({ y: res.out("out"), cat }));

        const weights = $.const(NeuralNet.init(net, 13n));
        const xMat = $.const(East.Matrix.fromArray([[1.0, 0.5, -0.5], [-1.0, 2.0, 0.25]]), MatrixType(FloatType));
        const batch = $.const(new Map([["x", NeuralNet.packFloat(xMat)]]), NeuralNet.Types.NnBatchType);
        const out = $.const(NeuralNet.run(net, weights, batch, ["y", "cat"], NeuralNet.runConfig({ device: "cpu" })));
        const yMat = $.const(NeuralNet.unwrapFloatMatrix(out.get("y")));
        const catVec = $.const(NeuralNet.unwrapFloatVector(out.get("cat")));
        return weights.has("layers.0.weight")
            .and(() => weights.has("layers.1.weight"))
            .and(() => weights.has("out.weight"))
            .and(() => yMat.rows().equal(2n))
            .and(() => yMat.cols().equal(2n))
            .and(() => catVec.length().equal(2n * (4n + 4n)));
    }),
    inputs: [[3n, 4n, 4n]],
    returns: true,
});

export const nnTrain = example({
    keywords: ["neural network", "nn_train", "NeuralNet", "train", "AdamW", "loss", "history", "fit", "build", "trainConfig"],
    description: "Build and train a network with NeuralNet.build and NeuralNet.trainConfig: fit y = 2x by least squares",
    fn: East.function([], BooleanType, ($) => {
        // One weight, no bias: pred = x·w, the loss its mean squared error against the target.
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            const target = g.input("target", 2n);
            const pred = x.linear(1n, 1n, { name: "scale", bias: false, init: { constant: 0.1 } });
            const err = pred.sub(target);
            const loss = err.mul(err).reshape([-1n]).mean(0n);
            return { loss, pred };
        }));

        const batch = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Matrix.fromArray([[1.0], [2.0], [3.0]]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[2.0], [4.0], [6.0]]))],
        ]), NeuralNet.Types.NnBatchType);

        const config = $.const(NeuralNet.trainConfig({
            loss: "loss",
            lr: 0.05,
            epochs: 60n,
            device: "cpu",
        }));

        const result = $.const(NeuralNet.train(net, NeuralNet.init(net, 0n), [batch], [], config));

        // sixty epochs, the loss falling, the weight approaching 2
        const first = $.const(result.history.get(0n).loss);
        const last = $.const(result.history.get(59n).loss);
        const w = $.const(result.weights.get("scale.weight").data.get(0n));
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
        const net = $.const(NeuralNet.build($, (_$, g) => {
            g.module("block", (_$, m) => {
                const x = m.input("x", 2n);
                const h = x.rmsNorm(4n, { name: "norm" });
                const proj = h.linear(4n, 4n, { name: "up" }).silu().linear(4n, 4n, { name: "down" });
                return { y: x.add(proj) };
            });

            const x = g.input("x", 2n);
            const target = g.input("target", 2n);
            const h = g.call("block", { x }, { prefix: "b0", precision: "f32" }).single();
            const pred = h.linear(4n, 1n, { name: "head", lrScale: 2.0 });
            const err = pred.sub(target);
            const loss = err.mul(err).reshape([-1n]).mean(0n);
            const mae = err.abs().reshape([-1n]).mean(0n);
            return { loss, mae, pred };
        }));

        const b1 = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Matrix.fromArray([[1, 0, -1, 0.5], [0, 1, 0.5, -1]]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[1.0], [-1.0]]))],
        ]), NeuralNet.Types.NnBatchType);
        const b2 = $.const(new Map([
            ["x", NeuralNet.packFloat(East.Matrix.fromArray([[0.5, -0.5, 1, 0], [-1, 0.5, 0, 1]]))],
            ["target", NeuralNet.packFloat(East.Matrix.fromArray([[0.5], [-0.5]]))],
        ]), NeuralNet.Types.NnBatchType);

        const cfg = $.const(NeuralNet.trainConfig({
            loss: "loss",
            validation: "loss",
            metrics: { mae: "mae" },
            lr: 0.02,
            epochs: 10n,
            gradAccumSteps: 2n,
            select: "best",
            device: "cpu",
        }));

        const result = $.const(NeuralNet.train(net, NeuralNet.init(net, 3n), [b1, b2], [b1], cfg));
        const last = $.const(result.history.get(9n));
        const first = $.const(result.history.get(0n));
        return last.loss.less(first.loss)
            .and(() => last.metrics.get("mae").match({
                some: (_$, v) => v.greaterEqual(0.0),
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
        const net = $.const(NeuralNet.build($, (_$, g) => {
            const x = g.input("x", 2n);
            return { y: x.linear(2n, 3n, { name: "fc" }) };
        }));
        const weights = $.const(NeuralNet.init(net, 7n));
        // weight name → torch name; the blob is torch.save's bytes, which torch.load reads
        const names = $.const(new Map([["fc.weight", "0.weight"], ["fc.bias", "0.bias"]]), DictType(StringType, StringType));
        const blob = $.const(NeuralNet.exportTorch(weights, names));
        const once = $.const(NeuralNet.importTorch(blob, names));
        // the state dict holds float32 tensors: the init's f64 weights come back at that precision
        // (within 1e-7 relative), and a round trip of a float32 weight is exact
        const w = $.const(weights.get("fc.weight").data);
        const rounding = $.const(once.get("fc.weight").data.map(($, v, i) => v.subtract(w.get(i)).abs().divide(w.get(i).abs().add(1e-30))).max());
        const twice = $.const(NeuralNet.importTorch(NeuralNet.exportTorch(once, names), names));
        const exact = $.const(twice.get("fc.weight").data.map(($, v, i) => v.subtract(once.get("fc.weight").data.get(i)).abs()).max());
        return rounding.less(1e-7).and(() => exact.equal(0.0)).and(() => once.get("fc.bias").shape.equal(weights.get("fc.bias").shape));
    }),
    inputs: [],
    returns: true,
});
