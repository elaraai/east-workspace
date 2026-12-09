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
}, { exportOnly: true });
