/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * PyMC Bayesian inference platform function tests
 */
import { East, variant, ArrayType } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { PyMC, PyMCLayerSpecType, PyMCModelBlobType } from "@elaraai/east-py-datascience";
import * as ex from "./pymc.examples.js";
import { PORTABLE_FIXTURE, decodeBase64 } from "./fixtures/portable_interchange.js";

/** A pickle that names a module these libraries do not have, as a trace an
 *  earlier release saved names arviz's InferenceData, which arviz 1.x removed. */
const unreadable = new TextEncoder().encode("cno_such_module_of_east\nInferenceData\n.");

describeEast("PyMC platform functions", (test) => {

    Assert.examples(test, { pymcRegression: ex.pymcRegression, pymcHierarchical: ex.pymcHierarchical, pymcMultiLayer: ex.pymcMultiLayer, pymcPosteriorPredictiveCheck: ex.pymcPosteriorPredictiveCheck });

    test("train regression and predict", $ => {
        // Simple linear: y = 2*x + 1
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.0],
            [5.0],
            [7.0],
            [9.0],
            [11.0],
        ]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('some', true),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const predict_config = $.let({
            layer: variant('none', null),
            n_samples: variant('some', 50n),
        });
        const predictions = $.let(PyMC.predict(model, X, predict_config));

        // Should return 5x1 matrix
        $(Assert.equal(predictions.rows(), 5n));
        $(Assert.equal(predictions.cols(), 1n));
        // Predictions should be close to observed (within tolerance for low samples)
        $(Assert.less(predictions.get(0n, 0n).subtract(East.value(3.0)).abs(), East.value(3.0)));
        $(Assert.less(predictions.get(4n, 0n).subtract(East.value(11.0)).abs(), East.value(5.0)));
    });

    test("posterior summary returns parameter info", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.0],
            [5.0],
            [7.0],
            [9.0],
            [11.0],
        ]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('some', true),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const summary = $.let(PyMC.posteriorSummary(model));

        // Should have at least one parameter summary (beta)
        $(Assert.greaterEqual(summary.length(), 1n));
    });

    test("diagnostics returns convergence info", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.0],
            [5.0],
            [7.0],
            [9.0],
            [11.0],
        ]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('some', true),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const diag = $.let(PyMC.diagnostics(model));

        // With 1 chain, rhat is not meaningful but should still return
        $(Assert.greaterEqual(diag.n_divergences, 0n));
    });

    test("predict distribution returns posterior samples", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [2.0],
            [4.0],
            [6.0],
        ]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('some', false),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const predict_config = $.let({
            layer: variant('none', null),
            n_samples: variant('some', 20n),
        });
        const dist = $.let(PyMC.predictDistribution(model, X, predict_config));

        // Should return (n_samples * n_targets) x n_obs or similar shape
        $(Assert.greater(dist.rows(), 0n));
        $(Assert.greater(dist.cols(), 0n));
    });

    test("posterior predictive check", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.0],
            [5.0],
            [7.0],
            [9.0],
            [11.0],
        ]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('some', true),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const ppc = $.let(PyMC.posteriorPredictiveCheck(model, X, Y));

        // Should return 1 fit result (1 target column)
        $(Assert.equal(ppc.length(), 1n));
        // MAE should be reasonable
        $(Assert.greaterEqual(ppc.get(0n).mae, East.value(0.0)));
    });

    test("posterior samples returns matrix", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.0],
            [5.0],
            [7.0],
            [9.0],
            [11.0],
        ]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('some', true),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const samples = $.let(PyMC.posteriorSamples(model, East.value("beta"), 50n));

        // Should return matrix of samples
        $(Assert.equal(samples.rows(), 50n));
        $(Assert.greater(samples.cols(), 0n));
    });

    test("train hierarchical model", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
            [6.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [2.0],
            [4.0],
            [6.0],
            [3.0],
            [5.0],
            [7.0],
        ]));
        const groups = $.let(new BigInt64Array([0n, 0n, 0n, 1n, 1n, 1n]));

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            pooling: variant('some', variant('partial', null)),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        const model = $.let(PyMC.trainHierarchical(X, Y, groups, config));
        const predict_config = $.let({
            layer: variant('none', null),
            n_samples: variant('some', 50n),
        });
        const predictions = $.let(PyMC.predict(model, X, predict_config));

        $(Assert.equal(predictions.rows(), 6n));
        $(Assert.equal(predictions.cols(), 1n));
    });

    test("train multi-layer model", $ => {
        const data = $.let([
            {
                name: East.value("X"),
                data: East.Matrix.fromArray([
                    [1.0, 0.5],
                    [2.0, 1.0],
                    [3.0, 1.5],
                    [4.0, 2.0],
                    [5.0, 2.5],
                ]),
            },
            {
                name: East.value("Y"),
                data: East.Matrix.fromArray([
                    [3.0],
                    [5.0],
                    [7.0],
                    [9.0],
                    [11.0],
                ]),
            },
        ]);

        const layers = $.let([
            {
                name: East.value("layer1"),
                input: East.value("X"),
                output: East.value("Y"),
                parameter: East.value("beta"),
                likelihood: variant('none' as const, null),
            },
        ], ArrayType(PyMCLayerSpecType));

        const config = $.let({
            layers,
            priors: variant('none', null),
            masks: variant('none', null),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
            force_full_mcmc: variant('some', true),
            fallback_l1_alpha: variant('none', null),
        });

        const model = $.let(PyMC.trainMultiLayer(data, config));
        const predict_config = $.let({
            layer: variant('some', East.value("layer1")),
            n_samples: variant('some', 50n),
        });
        const predictions = $.let(PyMC.predict(model, East.Matrix.fromArray([
            [1.0, 0.5],
            [2.0, 1.0],
        ]), predict_config));

        $(Assert.equal(predictions.rows(), 2n));
    });

    test("error: a model an earlier release saved, whose libraries this one no longer has, is to be trained again", $ => {
        const model = $.let(variant('pymc_regression', { data: unreadable, n_features: 1n, n_targets: 1n, include_intercept: true }), PyMCModelBlobType);
        $(Assert.throws(PyMC.diagnostics(model), /saved by an earlier release of east-py-datascience.*train it again with this release/));
    });

    test("multi-chain regression with Student-t likelihood and HalfNormal prior converges", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0],
            [2.0],
            [3.0],
            [4.0],
            [5.0],
            [6.0],
            [7.0],
            [8.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.1],
            [4.9],
            [7.2],
            [8.8],
            [11.1],
            [12.9],
            [15.2],
            [16.8],
        ]));

        const config = $.let({
            prior: variant('some', {
                distribution: variant('halfnormal', null),
                params: {
                    mu: variant('none', null),
                    sigma: variant('some', East.Matrix.fromArray([[5.0]])),
                    tau: variant('none', null),
                    lower: variant('none', null),
                    upper: variant('none', null),
                },
            }),
            likelihood: variant('some', variant('studentt', null)),
            include_intercept: variant('some', true),
            samples: variant('some', 200n),
            tune: variant('some', 150n),
            chains: variant('some', 2n),
            target_accept: variant('some', 0.85),
        });

        const model = $.let(PyMC.trainRegression(X, Y, config));
        const diag = $.let(PyMC.diagnostics(model));
        $(Assert.greaterEqual(diag.parameters.length(), 1n));
        $(Assert.less(diag.parameters.get(0n).rhat_max, East.value(1.15)));
        $(Assert.greater(diag.parameters.get(0n).ess_min, East.value(20.0)));

        const preds = $.let(PyMC.predict(model, X, {
            layer: variant('none', null),
            n_samples: variant('some', 100n),
        }));
        $(Assert.equal(preds.rows(), 8n));
        $(Assert.less(preds.get(0n, 0n).subtract(East.value(3.0)).abs(), East.value(1.5)));
        $(Assert.less(preds.get(7n, 0n).subtract(East.value(17.0)).abs(), East.value(1.5)));
    });

    test("interchange: PyMC posterior east-py-datascience sampled predicts and summarizes the same here", $ => {
        const model = $.const(variant("pymc_regression", {
            data: decodeBase64(PORTABLE_FIXTURE.pymc.data),
            n_features: BigInt(PORTABLE_FIXTURE.pymc.n_features),
            n_targets: BigInt(PORTABLE_FIXTURE.pymc.n_targets),
            include_intercept: PORTABLE_FIXTURE.pymc.include_intercept,
        }), PyMCModelBlobType);
        const X = $.let(East.Matrix.fromArray(PORTABLE_FIXTURE.pymc.X));
        const preds = $.let(PyMC.predict(model, X, {
            layer: variant("none", null),
            n_samples: variant("some", 40n),
        }));
        PORTABLE_FIXTURE.pymc.predictions.forEach((row, r) => {
            row.forEach((expected, c) => {
                $(Assert.less(preds.get(BigInt(r), BigInt(c)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            });
        });
        const summary = $.let(PyMC.posteriorSummary(model));
        $(Assert.equal(summary.length(), BigInt(PORTABLE_FIXTURE.pymc.summary.length)));
        PORTABLE_FIXTURE.pymc.summary.forEach((expected, i) => {
            $(Assert.equal(summary.get(BigInt(i)).parameter, East.value(expected.parameter)));
            $(Assert.less(summary.get(BigInt(i)).estimates.get(0n).mean.subtract(East.value(expected.mean)).abs(), East.value(1e-6)));
            $(Assert.less(summary.get(BigInt(i)).estimates.get(0n).sd.subtract(East.value(expected.sd)).abs(), East.value(1e-5)));
        });
        const diag = $.let(PyMC.diagnostics(model));
        $(Assert.equal(diag.n_divergences, BigInt(PORTABLE_FIXTURE.pymc.n_divergences)));
        const betaSamples = $.let(PyMC.posteriorSamples(model, East.value("beta"), 20n));
        $(Assert.equal(betaSamples.rows(), 20n));
        PORTABLE_FIXTURE.pymc.beta_samples.forEach((row, r) => {
            row.forEach((expected, c) => {
                $(Assert.less(betaSamples.get(BigInt(r), BigInt(c)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            });
        });
    });

    test("error: shape mismatch", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0], [2.0], [3.0]]));  // 3 samples
        const Y = $.let(East.Matrix.fromArray([[1.0], [2.0]]));  // 2 samples

        const config = $.let({
            prior: variant('none', null),
            likelihood: variant('none', null),
            include_intercept: variant('none', null),
            samples: variant('some', 100n),
            tune: variant('some', 50n),
            chains: variant('some', 1n),
            target_accept: variant('none', null),
        });

        $(Assert.throws(PyMC.trainRegression(X, Y, config), /pymc_train_regression.*3 samples.*2 samples/));
    });

    test("hardened: regression recovers posterior beta and intercept tightly", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0], [2.0], [3.0], [4.0], [5.0], [6.0], [7.0], [8.0], [9.0], [10.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [3.05], [4.95], [7.08], [8.92], [11.04], [12.96], [15.05], [16.95], [19.03], [20.97],
        ]));
        const model = $.let(PyMC.trainRegression(X, Y, {
            prior: variant("none", null),
            likelihood: variant("none", null),
            include_intercept: variant("some", true),
            samples: variant("some", 250n),
            tune: variant("some", 200n),
            chains: variant("some", 2n),
            target_accept: variant("some", 0.85),
        }));
        const summary = $.let(PyMC.posteriorSummary(model));
        const betaMean = $.let(summary.get(0n).estimates.get(0n).mean);
        const intMean = $.let(summary.get(1n).estimates.get(0n).mean);
        $(Assert.less(betaMean.subtract(East.value(2.0)).abs(), East.value(0.2)));
        $(Assert.less(intMean.subtract(East.value(1.0)).abs(), East.value(0.5)));
        const ppc = $.let(PyMC.posteriorPredictiveCheck(model, X, Y));
        $(Assert.greater(ppc.get(0n).correlation, East.value(0.99)));
        $(Assert.less(ppc.get(0n).mae, East.value(0.3)));
        $(Assert.greaterEqual(ppc.get(0n).coverage_95, East.value(0.5)));
    });

    test("hardened: all prior distributions (lognormal, halfcauchy, exponential, uniform, horseshoe) and poisson likelihood", $ => {
        const X = $.let(East.Matrix.fromArray([
            [1.0], [2.0], [3.0], [4.0], [5.0], [6.0],
        ]));
        const Y = $.let(East.Matrix.fromArray([
            [2.1], [3.9], [6.1], [7.9], [10.1], [11.9],
        ]));
        const noParams = {
            mu: variant("none" as const, null),
            sigma: variant("none" as const, null),
            tau: variant("none" as const, null),
            lower: variant("none" as const, null),
            upper: variant("none" as const, null),
        };
        const priors = [
            { distribution: variant("lognormal" as const, null), params: noParams },
            { distribution: variant("halfcauchy" as const, null), params: noParams },
            { distribution: variant("exponential" as const, null), params: { ...noParams, tau: variant("some" as const, 0.5) } },
            { distribution: variant("uniform" as const, null), params: { ...noParams, lower: variant("some" as const, 1.0), upper: variant("some" as const, 3.0) } },
            { distribution: variant("horseshoe" as const, null), params: noParams },
        ];
        for (const prior of priors) {
            const m = $.let(PyMC.trainRegression(X, Y, {
                prior: variant("some", prior),
                likelihood: variant("none", null),
                include_intercept: variant("some", false),
                samples: variant("some", 120n),
                tune: variant("some", 100n),
                chains: variant("some", 1n),
                target_accept: variant("some", 0.85),
            }));
            const pred = $.let(PyMC.predict(m, X, { layer: variant("none", null), n_samples: variant("some", 60n) }));
            $(Assert.less(pred.get(5n, 0n).subtract(East.value(12.0)).abs(), East.value(2.0)));
        }

        // Poisson likelihood on integer count data y ≈ 3*x
        const Ycnt = $.let(East.Matrix.fromArray([[3.0], [6.0], [9.0], [12.0], [15.0], [18.0]]));
        const mPois = $.let(PyMC.trainRegression(X, Ycnt, {
            prior: variant("some", { distribution: variant("halfnormal", null), params: { ...noParams, sigma: variant("some", East.Matrix.fromArray([[5.0]])) } }),
            likelihood: variant("some", variant("poisson", null)),
            include_intercept: variant("some", false),
            samples: variant("some", 150n),
            tune: variant("some", 120n),
            chains: variant("some", 1n),
            target_accept: variant("some", 0.85),
        }));
        const pPois = $.let(PyMC.predict(mPois, X, { layer: variant("none", null), n_samples: variant("some", 60n) }));
        $(Assert.less(pPois.get(5n, 0n).subtract(East.value(18.0)).abs(), East.value(3.0)));
    });

    test("hardened: hierarchical pooling modes (none, full) and multi-layer structural mask", $ => {
        const X = $.let(East.Matrix.fromArray([[1.0], [2.0], [3.0], [1.0], [2.0], [3.0]]));
        const Y = $.let(East.Matrix.fromArray([[2.0], [4.0], [6.0], [3.0], [6.0], [9.0]]));
        const groups = $.let(new BigInt64Array([0n, 0n, 0n, 1n, 1n, 1n]));

        for (const pooling of [variant("none" as const, null), variant("full" as const, null)]) {
            const mh = $.let(PyMC.trainHierarchical(X, Y, groups, {
                prior: variant("none", null),
                likelihood: variant("none", null),
                pooling: variant("some", pooling),
                samples: variant("some", 100n),
                tune: variant("some", 80n),
                chains: variant("some", 1n),
                target_accept: variant("none", null),
            }));
            const ph = $.let(PyMC.predict(mh, X, { layer: variant("none", null), n_samples: variant("some", 50n) }));
            $(Assert.equal(ph.rows(), 6n));
            // Average slope across groups is ~2.5, so x=3 predicts near 7.5
            $(Assert.less(ph.get(2n, 0n).subtract(East.value(7.5)).abs(), East.value(2.5)));
        }

        // Multi-layer with boolean structural mask zeroing feature 1
        const X2 = $.let(East.Matrix.fromArray([
            [1.0, 10.0], [2.0, -5.0], [3.0, 8.0], [4.0, -2.0], [5.0, 4.0],
        ]));
        const Y2 = $.let(East.Matrix.fromArray([[2.1], [3.9], [6.1], [7.9], [10.1]]));
        const ml = $.let(PyMC.trainMultiLayer(
            [{ name: East.value("X"), data: X2 }, { name: East.value("Y"), data: Y2 }],
            {
                layers: [{
                    name: East.value("l1"),
                    input: East.value("X"),
                    output: East.value("Y"),
                    parameter: East.value("W"),
                    likelihood: variant("none" as const, null),
                }],
                priors: variant("none", null),
                masks: variant("some", [{
                    name: East.value("W"),
                    mask: East.Matrix.fromArray([[true], [false]]),
                }]),
                samples: variant("some", 120n),
                tune: variant("some", 100n),
                chains: variant("some", 1n),
                target_accept: variant("none", null),
                force_full_mcmc: variant("some", true),
                fallback_l1_alpha: variant("none", null),
            },
        ));
        const mlPred = $.let(PyMC.predict(ml, East.Matrix.fromArray([[3.0, 999.0]]), {
            layer: variant("some", East.value("l1")),
            n_samples: variant("some", 60n),
        }));
        // Feature 0 weight should be ~2.0, and feature 1=999 must be masked out!
        $(Assert.less(mlPred.get(0n, 0n).subtract(East.value(6.0)).abs(), East.value(1.5)));
    });
}, { exportOnly: true });
