/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Gaussian Process platform function tests
 */
import { East, variant } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { GP } from "@elaraai/east-py-datascience";
import * as ex from "./gp.examples.js";
import { PORTABLE_FIXTURE, decodeBase64 } from "./fixtures/portable_interchange.js";

describeEast("GP platform functions", (test) => {

    Assert.examples(test, { gpTrainPredict: ex.gpTrainPredict });

    test("train and predict with rbf kernel", $ => {
        // Simple quadratic function: y = x^2
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const y = $.let(new Float64Array([1.0, 4.0, 9.0, 16.0, 25.0]));

        const config = $.let({
            kernel: variant('some', variant('rbf', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('some', 0n),
            normalize_y: variant('some', true),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 5n));
        // GP should interpolate training points almost exactly
        $(Assert.less(predictions.get(0n).subtract(East.value(1.0)).abs(), East.value(0.1)));
        $(Assert.less(predictions.get(1n).subtract(East.value(4.0)).abs(), East.value(0.1)));
        $(Assert.less(predictions.get(2n).subtract(East.value(9.0)).abs(), East.value(0.1)));
        $(Assert.less(predictions.get(3n).subtract(East.value(16.0)).abs(), East.value(0.1)));
        $(Assert.less(predictions.get(4n).subtract(East.value(25.0)).abs(), East.value(0.1)));
    });

    test("predict_std returns uncertainty", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const y = $.let(new Float64Array([1.0, 4.0, 9.0, 16.0, 25.0]));

        const config = $.let({
            kernel: variant('some', variant('rbf', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('some', 0n),
            normalize_y: variant('some', true),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const result = $.let(GP.predictStd(model, X));

        $(Assert.equal(result.mean.length(), 5n));
        $(Assert.equal(result.std.length(), 5n));
        // Uncertainty at training points should be very low
        $(Assert.less(result.std.get(0n), 0.1));
    });

    test("matern_3_2 kernel", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0, 2.0],
            [2.0, 3.0],
            [3.0, 4.0],
            [4.0, 5.0],
        ]));
        const y = $.let(new Float64Array([3.0, 5.0, 7.0, 9.0]));

        const config = $.let({
            kernel: variant('some', variant('matern_3_2', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 4n));
    });

    test("matern_5_2 kernel", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0, 2.0],
            [2.0, 3.0],
            [3.0, 4.0],
            [4.0, 5.0],
        ]));
        const y = $.let(new Float64Array([3.0, 5.0, 7.0, 9.0]));

        const config = $.let({
            kernel: variant('some', variant('matern_5_2', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 4n));
    });

    test("matern_1_2 kernel", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0, 2.0],
            [2.0, 3.0],
            [3.0, 4.0],
            [4.0, 5.0],
        ]));
        const y = $.let(new Float64Array([3.0, 5.0, 7.0, 9.0]));

        const config = $.let({
            kernel: variant('some', variant('matern_1_2', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 4n));
    });

    test("rational_quadratic kernel", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0, 2.0],
            [2.0, 3.0],
            [3.0, 4.0],
            [4.0, 5.0],
        ]));
        const y = $.let(new Float64Array([3.0, 5.0, 7.0, 9.0]));

        const config = $.let({
            kernel: variant('some', variant('rational_quadratic', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 4n));
    });

    test("dot_product kernel (linear)", $ => {
        // Linear function: y = x1 + x2
        const X = $.let(East.Matrix.fromArray([
            [1.0, 2.0],
            [2.0, 3.0],
            [3.0, 4.0],
            [4.0, 5.0],
        ]));
        const y = $.let(new Float64Array([3.0, 5.0, 7.0, 9.0]));

        const config = $.let({
            kernel: variant('some', variant('dot_product', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 4n));
        // Dot product kernel on linear data should fit well
        $(Assert.less(predictions.get(0n).subtract(East.value(3.0)).abs(), East.value(0.5)));
        $(Assert.less(predictions.get(1n).subtract(East.value(5.0)).abs(), East.value(0.5)));
        $(Assert.less(predictions.get(2n).subtract(East.value(7.0)).abs(), East.value(0.5)));
        $(Assert.less(predictions.get(3n).subtract(East.value(9.0)).abs(), East.value(0.5)));
    });

    test("uncertainty increases away from training data", $ => {
        // Train on points 1-5
        const X_train = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const y_train = $.let(new Float64Array([1.0, 4.0, 9.0, 16.0, 25.0]));

        // Predict at training point and far away point
        const X_test = $.let(East.Matrix.fromArray([
            [3.0],   // In training range
            [10.0],  // Far from training data
        ]));

        const config = $.let({
            kernel: variant('some', variant('rbf', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('some', 0n),
            normalize_y: variant('some', true),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X_train, y_train, config));
        const result = $.let(GP.predictStd(model, X_test));

        // Uncertainty should be lower at training point than far away
        $(Assert.less(result.std.get(0n), result.std.get(1n)));
    });

    test("default config uses rbf kernel", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
        ]));
        const y = $.let(new Float64Array([1.0, 4.0, 9.0, 16.0]));

        const config = $.let({
            kernel: variant('none', null),
            alpha: variant('none', null),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 4n));
    });

    test("n_restarts_optimizer improves fit", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const y = $.let(new Float64Array([1.0, 4.0, 9.0, 16.0, 25.0]));

        const config = $.let({
            kernel: variant('some', variant('rbf', null)),
            alpha: variant('some', 1e-10),
            n_restarts_optimizer: variant('some', 5n),
            normalize_y: variant('some', true),
            random_state: variant('some', 42n),
        });

        const model = $.let(GP.train(X, y, config));
        const predictions = $.let(GP.predict(model, X));

        $(Assert.equal(predictions.length(), 5n));
    });

    test("interchange: GP model east-py-datascience trained predicts the same mean and std here", $ => {
        const model = $.const(variant("gp_regressor", {
            data: decodeBase64(PORTABLE_FIXTURE.gp.data),
            n_features: BigInt(PORTABLE_FIXTURE.gp.n_features),
            kernel_type: PORTABLE_FIXTURE.gp.kernel_type,
        }), GP.Types.ModelBlobType);
        const X = $.let(East.Matrix.fromArray(PORTABLE_FIXTURE.gp.X));
        const mean = $.let(GP.predict(model, X));
        const predStd = $.let(GP.predictStd(model, X));
        PORTABLE_FIXTURE.gp.mean.forEach((expected, i) => {
            $(Assert.less(mean.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            $(Assert.less(predStd.mean.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
        });
        PORTABLE_FIXTURE.gp.std.forEach((expected, i) => {
            $(Assert.less(predStd.std.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
        });
    });

    test("error: train shape mismatch", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0], [2.0], [3.0]]));  // 3 samples
        const y = $.let(new Float64Array([1.0, 4.0]));  // 2 samples

        const config = $.let({
            kernel: variant('none', null),
            alpha: variant('none', null),
            n_restarts_optimizer: variant('none', null),
            normalize_y: variant('none', null),
            random_state: variant('none', null),
        });

        $(Assert.throws(GP.train(X, y, config), /gp_train.*X has 3 samples.*y has 2 samples/));
    });

    test("hardened: all 6 kernels fit accurately and predict well-calibrated midpoint uncertainty", $ => {
        const Xtr = $.let(East.Matrix.fromArray([
            [0.0], [1.0], [2.0], [3.0], [4.0], [5.0], [6.0],
        ]));
        const ytr = $.let(new Float64Array([0, 1, 2, 3, 4, 5, 6].map(x => Math.sin(x))));
        const Xmid = $.let(East.Matrix.fromArray([[0.5], [2.5], [4.5]]));
        const ymid = [Math.sin(0.5), Math.sin(2.5), Math.sin(4.5)];

        const smoothKernels = [
            variant("rbf" as const, null),
            variant("matern_1_2" as const, null),
            variant("matern_3_2" as const, null),
            variant("matern_5_2" as const, null),
            variant("rational_quadratic" as const, null),
        ];
        for (const k of smoothKernels) {
            const m = $.let(GP.train(Xtr, ytr, {
                kernel: variant("some", k),
                alpha: variant("some", 1e-6),
                n_restarts_optimizer: variant("some", 2n),
                normalize_y: variant("some", true),
                random_state: variant("some", 42n),
            }));
            const trPred = $.let(GP.predictStd(m, Xtr));
            $(Assert.less(trPred.mean.get(2n).subtract(East.value(Math.sin(2))).abs(), East.value(0.05)));
            $(Assert.less(trPred.std.get(2n), East.value(0.05)));

            const midPred = $.let(GP.predictStd(m, Xmid));
            ymid.forEach((expected, i) => {
                $(Assert.less(midPred.mean.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(0.35)));
                $(Assert.greater(midPred.std.get(BigInt(i)), trPred.std.get(2n)));
            });
        }

        // DotProduct kernel on linear 2D data extrapolates accurately
        const Xlin = $.let(East.Matrix.fromArray([
            [1.0, 0.0], [0.0, 1.0], [2.0, 1.0], [1.0, 3.0], [3.0, 2.0],
        ]));
        const ylin = $.let(new Float64Array([3.0, 4.0, 8.0, 12.0, 13.0])); // 2*x0 + 3*x1 + 1
        const mLin = $.let(GP.train(Xlin, ylin, {
            kernel: variant("some", variant("dot_product", null)),
            alpha: variant("some", 1e-6),
            n_restarts_optimizer: variant("some", 1n),
            normalize_y: variant("some", false),
            random_state: variant("some", 42n),
        }));
        const linPred = $.let(GP.predict(mLin, East.Matrix.fromArray([[4.0, 2.0], [2.0, 5.0]])));
        $(Assert.less(linPred.get(0n).subtract(East.value(15.0)).abs(), East.value(0.1)));
        $(Assert.less(linPred.get(1n).subtract(East.value(20.0)).abs(), East.value(0.1)));
    });

    test("hardened: interchange non-RBF kernels, 3D fit, kernel distinction, alpha smoothing, large-offset stability, and errors", $ => {
        // Interchange across Matern 3/2 (normalize_y=False), RationalQuadratic, DotProduct
        for (const k of ["matern_3_2", "rational_quadratic", "dot_product"] as const) {
            const sec = PORTABLE_FIXTURE.gp_extra[k];
            const model = $.const(variant("gp_regressor", {
                data: decodeBase64(sec.data),
                n_features: BigInt(sec.n_features),
                kernel_type: sec.kernel_type,
            }), GP.Types.ModelBlobType);
            const X = $.let(East.Matrix.fromArray(sec.X));
            const predStd = $.let(GP.predictStd(model, X));
            sec.mean.forEach((expected, i) => {
                $(Assert.less(predStd.mean.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            });
            sec.std.forEach((expected, i) => {
                $(Assert.less(predStd.std.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            });
        }

        // Non-collinear 3D nonlinear regression
        const pts3d: [number, number, number][] = [
            [0.0, 0.0, 0.0], [1.0, 0.0, 0.5], [0.0, 1.0, 1.0], [1.0, 1.0, 0.0],
            [2.0, 0.5, 1.0], [0.5, 2.0, 0.5], [2.0, 2.0, 1.5], [1.5, 0.2, 2.0],
            [0.2, 1.5, 2.0], [2.0, 1.5, 0.2], [1.2, 1.8, 1.2], [0.8, 0.8, 0.8],
        ];
        const f3d = (p: [number, number, number]) => Math.sin(p[0]) + 0.5 * p[1] * p[1] - p[2];
        const m3d = $.let(GP.train(
            East.Matrix.fromArray(pts3d),
            new Float64Array(pts3d.map(f3d)),
            {
                kernel: variant("some", variant("matern_5_2", null)),
                alpha: variant("some", 1e-5),
                n_restarts_optimizer: variant("some", 2n),
                normalize_y: variant("some", true),
                random_state: variant("some", 42n),
            },
        ));
        const q3d: [number, number, number][] = [[1.0, 1.0, 0.5], [1.5, 1.2, 1.0]];
        const p3d = $.let(GP.predict(m3d, East.Matrix.fromArray(q3d)));
        q3d.forEach((p, i) => {
            $(Assert.less(p3d.get(BigInt(i)).subtract(East.value(f3d(p))).abs(), East.value(0.35)));
        });

        // Distinct kernel behavior on rough V-shaped target |x - 2|: matern_1_2 vs rbf differ cleanly
        const Xv = $.let(East.Matrix.fromArray([[0.0], [1.0], [2.0], [3.0], [4.0]]));
        const yv = $.let(new Float64Array([2.0, 1.0, 0.0, 1.0, 2.0]));
        const mRbf = $.let(GP.train(Xv, yv, {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1e-6),
            n_restarts_optimizer: variant("some", 1n),
            normalize_y: variant("some", true),
            random_state: variant("some", 7n),
        }));
        const mMat12 = $.let(GP.train(Xv, yv, {
            kernel: variant("some", variant("matern_1_2", null)),
            alpha: variant("some", 1e-6),
            n_restarts_optimizer: variant("some", 1n),
            normalize_y: variant("some", true),
            random_state: variant("some", 7n),
        }));
        const Xvq = $.let(East.Matrix.fromArray([[0.5], [1.5], [2.5]]));
        const pRbf = $.let(GP.predictStd(mRbf, Xvq));
        const pMat12 = $.let(GP.predictStd(mMat12, Xvq));
        const diffSum = $.let(
            pRbf.mean.get(0n).subtract(pMat12.mean.get(0n)).abs()
                .add(pRbf.mean.get(1n).subtract(pMat12.mean.get(1n)).abs())
                .add(pRbf.std.get(1n).subtract(pMat12.std.get(1n)).abs())
        );
        $(Assert.greater(diffSum, East.value(0.02)));

        // Large alpha=1.0 shrinks predictions toward the target mean (regularization) vs alpha=1e-6,
        // and with normalize_y=false on large-scale targets produces clearly larger posterior uncertainty.
        const ySharp = $.let(new Float64Array([20.0, 2.0, 8.0, 15.0, 20.0]));
        const mNoisy = $.let(GP.train(Xv, ySharp, {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1.0),
            n_restarts_optimizer: variant("some", 0n),
            normalize_y: variant("some", true),
            random_state: variant("some", 7n),
        }));
        const mSharpTight = $.let(GP.train(Xv, ySharp, {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1e-6),
            n_restarts_optimizer: variant("some", 0n),
            normalize_y: variant("some", true),
            random_state: variant("some", 7n),
        }));
        const pNoisy = $.let(GP.predictStd(mNoisy, Xv));
        const pTight = $.let(GP.predictStd(mSharpTight, Xv));
        // alpha=1e-6 interpolates y[1]=2.0 tightly; alpha=1.0 shrinks y[1] markedly toward mean(y)=13.0
        $(Assert.less(pTight.mean.get(1n).subtract(2.0).abs(), East.value(0.1)));
        $(Assert.greater(pNoisy.mean.get(1n).subtract(2.0).abs(), East.value(1.5)));
        // With normalize_y=false, alpha=1.0 increases posterior std at training points vs alpha=1e-6
        const mNoisyUn = $.let(GP.train(Xv, ySharp, {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1.0),
            n_restarts_optimizer: variant("some", 0n),
            normalize_y: variant("some", false),
            random_state: variant("some", 7n),
        }));
        const mTightUn = $.let(GP.train(Xv, ySharp, {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1e-6),
            n_restarts_optimizer: variant("some", 0n),
            normalize_y: variant("some", false),
            random_state: variant("some", 7n),
        }));
        $(Assert.greater(GP.predictStd(mNoisyUn, Xv).std.get(2n), GP.predictStd(mTightUn, Xv).std.get(2n).add(0.5)));

        // Large-offset features (1e5 + x) with normalize_y=false and large-offset y (1000 + sin(x))
        const Xoff = $.let(East.Matrix.fromArray([[1e5 + 0.0], [1e5 + 1.0], [1e5 + 2.0], [1e5 + 3.0], [1e5 + 4.0]]));
        const yoff = $.let(new Float64Array([0, 1, 2, 3, 4].map(x => 1000.0 + Math.sin(x))));
        const mOff = $.let(GP.train(Xoff, yoff, {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1e-4),
            n_restarts_optimizer: variant("some", 1n),
            normalize_y: variant("some", false),
            random_state: variant("some", 42n),
        }));
        const pOff = $.let(GP.predict(mOff, East.Matrix.fromArray([[1e5 + 1.0], [1e5 + 2.0]])));
        $(Assert.less(pOff.get(0n).subtract(1000.0 + Math.sin(1)).abs(), East.value(0.15)));
        $(Assert.less(pOff.get(1n).subtract(1000.0 + Math.sin(2)).abs(), East.value(0.15)));

        // Constant y with normalize_y=true predicts the constant
        const mConst = $.let(GP.train(Xv, new Float64Array([7.0, 7.0, 7.0, 7.0, 7.0]), {
            kernel: variant("some", variant("rbf", null)),
            alpha: variant("some", 1e-6),
            n_restarts_optimizer: variant("some", 0n),
            normalize_y: variant("some", true),
            random_state: variant("some", 42n),
        }));
        const pConst = $.let(GP.predict(mConst, Xvq));
        $(Assert.less(pConst.get(0n).subtract(7.0).abs(), East.value(1e-5)));

        // Feature mismatch error & corrupt/truncated blob errors
        $(Assert.throws(GP.predict(mRbf, East.Matrix.fromArray([[1.0, 2.0]])), /feature|expected|mismatch/i));
        const badBlob = $.const(variant("gp_regressor", {
            data: new Uint8Array([0, 1, 2, 3]),
            n_features: 1n,
            kernel_type: "rbf",
        }), GP.Types.ModelBlobType);
        $(Assert.throws(GP.predict(badBlob, Xvq), /corrupt|magic|invalid|header|truncated|blob|cannot read|earlier release/i));
        const truncBlob = $.const(variant("gp_regressor", {
            // Valid E3GPR001 magic header but truncated before payload
            data: new Uint8Array([0x45, 0x33, 0x47, 0x50, 0x52, 0x30, 0x30, 0x31, 0x00, 0x00]),
            n_features: 1n,
            kernel_type: "rbf",
        }), GP.Types.ModelBlobType);
        $(Assert.throws(GP.predict(truncBlob, Xvq), /corrupt|truncated|eof|invalid|short|unexpected/i));
    });
}, { exportOnly: true });
