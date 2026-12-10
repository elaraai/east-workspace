/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * SciPy platform function tests
 */
import {East, FloatType, variant, VectorType} from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { Scipy } from "@elaraai/east-py-datascience";
import * as optEx from "./scipy.optimization.examples.js";
import * as curvefitEx from "./scipy.curvefit.examples.js";
import * as interpEx from "./scipy.interpolate.examples.js";
import * as statsEx from "./scipy.stats.examples.js";
import * as distEx from "./scipy.distribution.examples.js";
import { PORTABLE_FIXTURE, decodeBase64 } from "./fixtures/portable_interchange.js";

describeEast("Scipy platform functions", (test) => {

    Assert.examples(test, { scipyStatsDescribe: statsEx.scipyStatsDescribe, scipyCorrelation: statsEx.scipyCorrelation, scipyPercentile: statsEx.scipyPercentile, scipyRobustStats: statsEx.scipyRobustStats });

    test("stats_describe computes correct statistics", $ => {
        const data = $.let(new Float64Array([1.0, 2.0, 3.0, 4.0, 5.0]));

        const result = $.let(Scipy.statsDescribe(data));

        $(Assert.equal(result.count, 5n));
        $(Assert.equal(result.mean, East.value(3.0)));
        $(Assert.equal(result.min, East.value(1.0)));
        $(Assert.equal(result.max, East.value(5.0)));
    });

    test("stats_pearsonr computes correlation", $ => {
        // Perfect positive correlation
        const x = $.let(new Float64Array([1.0, 2.0, 3.0, 4.0, 5.0]));
        const y = $.let(new Float64Array([2.0, 4.0, 6.0, 8.0, 10.0]));

        const result = $.let(Scipy.statsPearsonr(x, y));

        // Should be ~1.0 for perfect correlation
        $(Assert.greater(result.correlation, East.value(0.99)));
    });

    test("stats_spearmanr computes rank correlation", $ => {
        // Perfect positive rank correlation
        const x = $.let(new Float64Array([1.0, 2.0, 3.0, 4.0, 5.0]));
        const y = $.let(new Float64Array([10.0, 20.0, 30.0, 40.0, 50.0]));

        const result = $.let(Scipy.statsSpearmanr(x, y));

        $(Assert.greater(result.correlation, East.value(0.99)));
    });

    Assert.examples(test, { scipyCurveFit: curvefitEx.scipyCurveFit });

    test("curve_fit fits linear function", $ => {
        // Linear data: y = 2 + 3*x
        const x = $.let(new Float64Array([0.0, 1.0, 2.0, 3.0, 4.0]));
        const y = $.let(new Float64Array([2.0, 5.0, 8.0, 11.0, 14.0]));

        const config = $.let({
            max_iter: variant('some', 5000n),
            initial_guess: variant('none', null),
        });

        const result = $.let(Scipy.curveFit(
            variant('linear', null),
            x,
            y,
            config
        ));

        $(Assert.equal(result.success, true));
        $(Assert.greater(result.r_squared, East.value(0.99)));
        // params[0] should be ~2.0 (intercept), params[1] should be ~3.0 (slope)
    });

    test("curve_fit fits exponential decay", $ => {
        // Exponential decay: y = 10 * exp(-0.5 * x)
        const x = $.let(new Float64Array([0.0, 1.0, 2.0, 3.0, 4.0]));
        const y = $.let(new Float64Array([10.0, 6.065, 3.679, 2.231, 1.353]));

        const config = $.let({
            max_iter: variant('some', 5000n),
            initial_guess: variant('none', null),
        });

        const result = $.let(Scipy.curveFit(
            variant('exponential_decay', null),
            x,
            y,
            config
        ));

        $(Assert.equal(result.success, true));
        $(Assert.greater(result.r_squared, East.value(0.99)));
    });

    Assert.examples(test, { scipyInterpolate: interpEx.scipyInterpolate });

    test("interpolate_1d_fit and predict works", $ => {
        // Known data points
        const x = $.let(new Float64Array([0.0, 1.0, 2.0, 3.0, 4.0]));
        const y = $.let(new Float64Array([0.0, 1.0, 4.0, 9.0, 16.0]));

        const config = $.let({
            kind: variant('some', variant('linear', null)),
        });

        // Fit interpolator
        const interp = $.let(Scipy.interpolate1dFit(x, y, config));

        // Predict at known and interpolated points
        const x_new = $.let(new Float64Array([0.5, 1.5, 2.5]));
        const y_pred = $.let(Scipy.interpolate1dPredict(interp, x_new));

        // Check dimensions
        $(Assert.equal(y_pred.length(), 3n));
    });

    Assert.examples(test, { scipyMinimize: optEx.scipyMinimize, scipyMinimizeQuadratic: optEx.scipyMinimizeQuadratic, scipyDualAnnealing: optEx.scipyDualAnnealing });

    test("optimize_minimize finds minimum", $ => {
        // Minimize sum of squares (minimum at origin)
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.multiply(x0).add(x1.multiply(x1)));
        });

        const x0 = $.let(new Float64Array([1.0, 1.0]));
        const config = $.let({
            method: variant('some', variant('l_bfgs_b', null)),
            max_iter: variant('some', 100n),
            tol: variant('some', 0.000001),
        });

        const result = $.let(Scipy.optimizeMinimize(objective, x0, config));

        $(Assert.equal(result.success, true));
        $(Assert.less(result.fun, East.value(0.01)));
    });

    test("optimize_minimize_quadratic finds minimum", $ => {
        // Minimize f(x) = 0.5 * x'Ax + b'x + c
        // A = [[2, 0], [0, 2]], b = [-2, -2], c = 0
        // Minimum at x = [1, 1], f(x) = -2

        const x0 = $.let(new Float64Array([0.0, 0.0]));
        const A_matrix = $.let(East.Matrix.fromArray([[2.0, 0.0], [0.0, 2.0]]));
        const quadratic = $.let({
            A: A_matrix,
            b: new Float64Array([-2.0, -2.0]),
            c: 0.0,
        });
        const config = $.let({
            method: variant('some', variant('l_bfgs_b', null)),
            max_iter: variant('some', 100n),
            tol: variant('some', 0.000001),
        });

        const result = $.let(Scipy.optimizeMinimizeQuadratic(x0, quadratic, config));

        $(Assert.equal(result.success, true));
        $(Assert.less(result.fun, East.value(-1.9)));
    });

    test("curve_fit fits custom function", $ => {
        // Custom function: y = a * sin(b * x)
        // Use data: sin(x) at x = [0, π/2, π, 3π/2, 2π]
        // Expected params: a ~ 1.0, b ~ 1.0
        const x = $.let(new Float64Array([0.0, 1.5708, 3.1416, 4.7124, 6.2832]));
        const y = $.let(new Float64Array([0.0, 1.0, 0.0, -1.0, 0.0]));

        // Define custom curve function: a * sin(b * x)
        // Takes (x, params, fixed_params) - fixed_params unused here
        const customFn = East.function(
            [FloatType, VectorType(FloatType), VectorType(FloatType)],
            FloatType,
            ($, x_val, params, _fixed_params) => {
                const a = $.let(params.get(0n));
                const b = $.let(params.get(1n));
                return $.return(a.multiply(b.multiply(x_val).sin()));
            }
        );

        const config = $.let({
            max_iter: variant('some', 5000n),
            initial_guess: variant('some', new Float64Array([1.0, 1.0])),
        });

        const result = $.let(Scipy.curveFit(
            variant('custom', {
                fn: customFn,
                n_params: 2n,
                param_bounds: variant('none', null),
                fixed_params: variant('none', null),
            }),
            x,
            y,
            config
        ));

        $(Assert.equal(result.success, true));
        $(Assert.greater(result.r_squared, East.value(0.9)));
    });

    test("curve_fit with fixed_params passes through to custom function", $ => {
        // Custom function: y = a * exp(-b * x) + c
        // where c is a fixed offset passed via fixed_params
        // Data: y = 2 * exp(-0.5 * x) + 3
        const x = $.let(new Float64Array([0.0, 1.0, 2.0, 3.0, 4.0]));
        const y = $.let(new Float64Array([5.0, 4.213, 3.736, 3.446, 3.271]));  // 2*exp(-0.5*x) + 3

        // Custom function takes (x, params, fixed_params)
        // params = [a, b], fixed_params = [c]
        const customFn = East.function(
            [FloatType, VectorType(FloatType), VectorType(FloatType)],
            FloatType,
            ($, x_val, params, fixed_params) => {
                const a = $.let(params.get(0n));
                const b = $.let(params.get(1n));
                const c = $.let(fixed_params.get(0n));  // Fixed offset from fixed_params
                // y = a * exp(-b * x) + c
                return $.return(a.multiply(b.negate().multiply(x_val).exp()).add(c));
            }
        );

        const config = $.let({
            max_iter: variant('some', 5000n),
            initial_guess: variant('some', new Float64Array([1.0, 1.0])),  // Initial guess for [a, b]
        });

        const result = $.let(Scipy.curveFit(
            variant('custom', {
                fn: customFn,
                n_params: 2n,  // Only fitting a and b
                param_bounds: variant('none', null),
                fixed_params: variant('some', new Float64Array([3.0])),  // c = 3.0 is fixed
            }),
            x,
            y,
            config
        ));

        $(Assert.equal(result.success, true));
        $(Assert.greater(result.r_squared, East.value(0.95)));
        // params[0] should be ~2.0 (a), params[1] should be ~0.5 (b)
    });

    // Note: "unknown_curve" error test removed - East now validates variant types
    // at construction time, catching invalid variants before reaching Python runtime

    test("optimize_dual_annealing finds global minimum", $ => {
        // Rastrigin-like function with multiple local minima
        // f(x) = sum(x_i^2) - has global minimum at origin
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            // Simple sum of squares - global min at (0, 0)
            return $.return(x0.multiply(x0).add(x1.multiply(x1)));
        });

        const bounds = $.let({
            lower: new Float64Array([-5.0, -5.0]),
            upper: new Float64Array([5.0, 5.0]),
        });

        const config = $.let({
            maxfun: variant('none', null),  // Use default (1e7) - algorithm needs ~2000 evals
            maxiter: variant('some', 500n),
            initial_temp: variant('none', null),
            restart_temp_ratio: variant('none', null),
            visit: variant('none', null),
            accept: variant('none', null),
            seed: variant('some', 42n),
            no_local_search: variant('none', null),
        });

        const result = $.let(Scipy.optimizeDualAnnealing(
            objective,
            variant('none', null),  // No initial guess
            bounds,
            config
        ));

        $(Assert.equal(result.success, true));
        $(Assert.less(result.fun, East.value(0.1)));  // Should find near-global minimum
    });

    test("optimize_dual_annealing with initial guess", $ => {
        // Minimize x^2 + y^2
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.multiply(x0).add(x1.multiply(x1)));
        });

        const x0 = $.let(new Float64Array([1.0, 1.0]));  // Start near (1, 1)
        const bounds = $.let({
            lower: new Float64Array([-10.0, -10.0]),
            upper: new Float64Array([10.0, 10.0]),
        });

        const config = $.let({
            maxfun: variant('none', null),  // Use default - no_local_search needs fewer evals
            maxiter: variant('some', 200n),
            initial_temp: variant('none', null),
            restart_temp_ratio: variant('none', null),
            visit: variant('none', null),
            accept: variant('none', null),
            seed: variant('some', 123n),
            no_local_search: variant('some', true),  // Faster without local search
        });

        const result = $.let(Scipy.optimizeDualAnnealing(
            objective,
            variant('some', x0),  // With initial guess
            bounds,
            config
        ));

        $(Assert.equal(result.success, true));
        $(Assert.less(result.fun, East.value(1.0)));
    });
    Assert.examples(test, { scipyHistogram: distEx.scipyHistogram, scipyKde: distEx.scipyKde });

    test("histogram basic computes bins and edges", $ => {
        const data = $.let(new Float64Array([1, 2, 2, 3, 3, 3, 4, 4, 5, 5]));

        const config = $.let({
            bins: variant('none', null),
            bin_method: variant('none', null),
            range_min: variant('none', null),
            range_max: variant('none', null),
            density: variant('none', null),
            weights: variant('none', null),
        });

        const result = $.let(Scipy.histogram(data, config));

        // Default 10 bins
        $(Assert.equal(result.counts.length(), 10n));
        // bin_edges = counts + 1
        $(Assert.equal(result.bin_edges.length(), 11n));
        // All counts non-negative
        $(Assert.greaterEqual(result.counts.get(0n), East.value(0.0)));
    });

    test("histogram with density normalizes output", $ => {
        const data = $.let(new Float64Array([1, 2, 2, 3, 3, 3, 4, 4, 5, 5]));

        const config = $.let({
            bins: variant('none', null),
            bin_method: variant('none', null),
            range_min: variant('none', null),
            range_max: variant('none', null),
            density: variant('some', true),
            weights: variant('none', null),
        });

        const result = $.let(Scipy.histogram(data, config));

        // All density values >= 0
        $(Assert.greaterEqual(result.counts.get(0n), East.value(0.0)));
    });

    test("histogram with explicit bins", $ => {
        const data = $.let(new Float64Array([1, 2, 2, 3, 3, 3, 4, 4, 5, 5]));

        const config = $.let({
            bins: variant('some', 3n),
            bin_method: variant('none', null),
            range_min: variant('none', null),
            range_max: variant('none', null),
            density: variant('none', null),
            weights: variant('none', null),
        });

        const result = $.let(Scipy.histogram(data, config));

        $(Assert.equal(result.counts.length(), 3n));
    });

    test("kde fit and evaluate produces densities", $ => {
        const data = $.let(new Float64Array([1, 2, 2, 3, 3, 3, 4, 4, 5]));

        const config = $.let({
            bandwidth: variant('none', null),
            bandwidth_scalar: variant('none', null),
            weights: variant('none', null),
        });

        const model = $.let(Scipy.kdeFit(data, config));

        const points = $.let(new Float64Array([1, 2, 3, 4, 5]));
        const densities = $.let(Scipy.kdeEvaluate(model, points));

        // Should produce 5 density values
        $(Assert.equal(densities.length(), 5n));
        // All densities should be positive
        $(Assert.greater(densities.get(0n), East.value(0.0)));
        $(Assert.greater(densities.get(1n), East.value(0.0)));
        $(Assert.greater(densities.get(2n), East.value(0.0)));
        // Peak density near 3 (most frequent value)
        $(Assert.greater(densities.get(2n), densities.get(0n)));
    });

    test("stats_percentileofscore computes percentile rank", $ => {
        const data = $.let(new Float64Array([1.0, 2.0, 3.0, 4.0, 5.0]));

        // 3.0 is the median of [1,2,3,4,5] — should be 50th percentile (weak kind)
        const pct = $.let(Scipy.statsPercentileOfScore(data, East.value(3.0)));
        $(Assert.equal(pct, East.value(60.0)));

        // Value below all data should be 0
        const pct_low = $.let(Scipy.statsPercentileOfScore(data, East.value(0.0)));
        $(Assert.equal(pct_low, East.value(0.0)));

        // Value above all data should be 100
        const pct_high = $.let(Scipy.statsPercentileOfScore(data, East.value(6.0)));
        $(Assert.equal(pct_high, East.value(100.0)));
    });

    test("kde with custom bandwidth produces positive densities", $ => {
        const data = $.let(new Float64Array([1, 2, 2, 3, 3, 3, 4, 4, 5]));

        const config = $.let({
            bandwidth: variant('none', null),
            bandwidth_scalar: variant('some', 0.5),
            weights: variant('none', null),
        });

        const model = $.let(Scipy.kdeFit(data, config));

        const points = $.let(new Float64Array([1, 2, 3, 4, 5]));
        const densities = $.let(Scipy.kdeEvaluate(model, points));

        $(Assert.greater(densities.get(0n), East.value(0.0)));
        $(Assert.greater(densities.get(4n), East.value(0.0)));
    });

    test("interchange: interp1d and KDE blobs east-py-datascience fitted evaluate the same here", $ => {
        const interpKind = PORTABLE_FIXTURE.scipy.interp1d.kind === "cubic"
            ? variant("cubic", null)
            : PORTABLE_FIXTURE.scipy.interp1d.kind === "quadratic"
                ? variant("quadratic", null)
                : variant("linear", null);
        const interp = $.const(variant("scipy_interp_1d", {
            data: decodeBase64(PORTABLE_FIXTURE.scipy.interp1d.data),
            kind: interpKind,
        }), Scipy.Types.ModelBlobType);
        const yInterp = $.let(Scipy.interpolate1dPredict(interp, Float64Array.from(PORTABLE_FIXTURE.scipy.interp1d.x_query)));
        PORTABLE_FIXTURE.scipy.interp1d.y_eval.forEach((expected, i) => {
            $(Assert.less(yInterp.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
        });

        const kde = $.const(variant("scipy_kde", {
            data: decodeBase64(PORTABLE_FIXTURE.scipy.kde.data),
            metadata: {
                bandwidth: PORTABLE_FIXTURE.scipy.kde.bandwidth,
                data_min: PORTABLE_FIXTURE.scipy.kde.data_min,
                data_max: PORTABLE_FIXTURE.scipy.kde.data_max,
            },
        }), Scipy.Types.ModelBlobType);
        const yKde = $.let(Scipy.kdeEvaluate(kde, Float64Array.from(PORTABLE_FIXTURE.scipy.kde.x_query)));
        PORTABLE_FIXTURE.scipy.kde.y_eval.forEach((expected, i) => {
            $(Assert.less(yKde.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
        });
    });

    test("hardened: stats_describe, pearsonr, spearmanr match SciPy exact variance/skew/kurtosis/p_value", $ => {
        const skewed = $.let(new Float64Array([1.0, 2.0, 2.0, 3.0, 5.0, 8.0, 14.0]));
        const desc = $.let(Scipy.statsDescribe(skewed));
        $(Assert.equal(desc.count, 7n));
        $(Assert.less(desc.mean.subtract(East.value(5.0)).abs(), East.value(1e-12)));
        $(Assert.less(desc.variance.subtract(East.value(21.333333333333332)).abs(), East.value(1e-9)));
        $(Assert.less(desc.skewness.subtract(East.value(1.1509981219079997)).abs(), East.value(1e-6)));
        $(Assert.less(desc.kurtosis.subtract(East.value(0.023193359375000444)).abs(), East.value(1e-6)));

        const x = $.let(new Float64Array([1.0, 2.0, 2.0, 4.0, 5.0, 6.0, 8.0, 9.0]));
        const y = $.let(new Float64Array([2.1, 3.5, 4.0, 3.8, 7.2, 6.5, 9.1, 8.8]));
        const pr = $.let(Scipy.statsPearsonr(x, y));
        $(Assert.less(pr.correlation.subtract(East.value(0.9514678019770985)).abs(), East.value(1e-6)));
        $(Assert.less(pr.pvalue.subtract(East.value(0.00027547758837142606)).abs(), East.value(1e-6)));

        const sr = $.let(Scipy.statsSpearmanr(x, y));
        $(Assert.less(sr.correlation.subtract(East.value(0.9101959590540767)).abs(), East.value(1e-6)));
        $(Assert.less(sr.pvalue.subtract(East.value(0.0016908608862384292)).abs(), East.value(1e-6)));
    });

    test("hardened: interpolate_1d linear, quadratic, cubic match SciPy exact values", $ => {
        const ix = $.let(new Float64Array([0.0, 1.0, 2.0, 3.0, 4.0, 5.0]));
        const iy = $.let(new Float64Array([
            Math.sin(0), Math.sin(1), Math.sin(2), Math.sin(3), Math.sin(4), Math.sin(5),
        ]));
        const xq = $.let(new Float64Array([0.5, 1.5, 2.5, 3.5, 4.5]));

        const lin = $.let(Scipy.interpolate1dPredict(Scipy.interpolate1dFit(ix, iy, { kind: variant("some", variant("linear", null)) }), xq));
        [0.42073549, 0.87538421, 0.52520872, -0.30784124, -0.85786338].forEach((e, i) => {
            $(Assert.less(lin.get(BigInt(i)).subtract(East.value(e)).abs(), East.value(1e-6)));
        });

        const quad = $.let(Scipy.interpolate1dPredict(Scipy.interpolate1dFit(ix, iy, { kind: variant("some", variant("quadratic", null)) }), xq));
        [0.51401301, 0.98237393, 0.59481704, -0.34960642, -0.95990845].forEach((e, i) => {
            $(Assert.less(quad.get(BigInt(i)).subtract(East.value(e)).abs(), East.value(1e-5)));
        });

        const cub = $.let(Scipy.interpolate1dPredict(Scipy.interpolate1dFit(ix, iy, { kind: variant("some", variant("cubic", null)) }), xq));
        [0.50123033, 0.9883005, 0.59666684, -0.34443418, -0.99522063].forEach((e, i) => {
            $(Assert.less(cub.get(BigInt(i)).subtract(East.value(e)).abs(), East.value(1e-5)));
        });
    });

    test("hardened: curve_fit recovers exact parameters across all curve families and active bounds", $ => {
        const cfg = $.let({ max_iter: variant("some", 5000n), initial_guess: variant("none", null) });
        const xs = [0, 1, 2, 3, 4, 5, 6];
        const x = $.let(new Float64Array(xs));

        // linear: y = 2.5 + 1.5*x
        const rLin = $.let(Scipy.curveFit(variant("linear", null), x, new Float64Array(xs.map(v => 2.5 + 1.5 * v)), cfg));
        $(Assert.equal(rLin.success, true));
        $(Assert.less(rLin.params.get(0n).subtract(East.value(2.5)).abs(), East.value(1e-4)));
        $(Assert.less(rLin.params.get(1n).subtract(East.value(1.5)).abs(), East.value(1e-4)));

        // exponential_with_offset: y = 3.0 + 7.0 * exp(-0.4 * x)
        const rExpOff = $.let(Scipy.curveFit(variant("exponential_with_offset", null), x, new Float64Array(xs.map(v => 3.0 + 7.0 * Math.exp(-0.4 * v))), cfg));
        $(Assert.equal(rExpOff.success, true));
        $(Assert.less(rExpOff.params.get(0n).subtract(East.value(3.0)).abs(), East.value(1e-2)));
        $(Assert.less(rExpOff.params.get(1n).subtract(East.value(7.0)).abs(), East.value(1e-2)));
        $(Assert.less(rExpOff.params.get(2n).subtract(East.value(0.4)).abs(), East.value(1e-2)));

        // exponential_growth: y = 2.0 * exp(0.3 * x)
        const rExpGr = $.let(Scipy.curveFit(variant("exponential_growth", null), x, new Float64Array(xs.map(v => 2.0 * Math.exp(0.3 * v))), cfg));
        $(Assert.equal(rExpGr.success, true));
        $(Assert.less(rExpGr.params.get(0n).subtract(East.value(2.0)).abs(), East.value(1e-2)));
        $(Assert.less(rExpGr.params.get(1n).subtract(East.value(0.3)).abs(), East.value(1e-2)));

        // logistic: y = 10 / (1 + exp(-1.2 * (x - 3.0)))
        const rLog = $.let(Scipy.curveFit(variant("logistic", null), x, new Float64Array(xs.map(v => 10.0 / (1.0 + Math.exp(-1.2 * (v - 3.0))))), cfg));
        $(Assert.equal(rLog.success, true));
        $(Assert.less(rLog.params.get(0n).subtract(East.value(10.0)).abs(), East.value(0.1)));
        $(Assert.less(rLog.params.get(1n).subtract(East.value(1.2)).abs(), East.value(0.1)));
        $(Assert.less(rLog.params.get(2n).subtract(East.value(3.0)).abs(), East.value(0.1)));

        // gompertz: y = 12 * exp(-2.5 * exp(-0.6 * x))
        const rGomp = $.let(Scipy.curveFit(variant("gompertz", null), x, new Float64Array(xs.map(v => 12.0 * Math.exp(-2.5 * Math.exp(-0.6 * v)))), cfg));
        $(Assert.equal(rGomp.success, true));
        $(Assert.greater(rGomp.r_squared, East.value(0.995)));
        $(Assert.less(rGomp.params.get(0n).subtract(East.value(12.0)).abs(), East.value(0.2)));

        // power_law: y = 3.0 * x^1.5 (x > 0)
        const xp = [1, 2, 3, 4, 5, 6];
        const rPow = $.let(Scipy.curveFit(variant("power_law", null), new Float64Array(xp), new Float64Array(xp.map(v => 3.0 * Math.pow(v, 1.5))), cfg));
        $(Assert.equal(rPow.success, true));
        $(Assert.less(rPow.params.get(0n).subtract(East.value(3.0)).abs(), East.value(1e-2)));
        $(Assert.less(rPow.params.get(1n).subtract(East.value(1.5)).abs(), East.value(1e-2)));

        // quadratic & cubic
        const rQuad = $.let(Scipy.curveFit(variant("quadratic", null), x, new Float64Array(xs.map(v => 1.0 - 2.0 * v + 0.5 * v * v)), cfg));
        $(Assert.equal(rQuad.success, true));
        $(Assert.less(rQuad.params.get(0n).subtract(East.value(1.0)).abs(), East.value(1e-3)));
        $(Assert.less(rQuad.params.get(1n).subtract(East.value(-2.0)).abs(), East.value(1e-3)));
        $(Assert.less(rQuad.params.get(2n).subtract(East.value(0.5)).abs(), East.value(1e-3)));

        const rCub = $.let(Scipy.curveFit(variant("cubic", null), x, new Float64Array(xs.map(v => 1.0 + 0.5 * v - 0.2 * v * v + 0.1 * v * v * v)), cfg));
        $(Assert.equal(rCub.success, true));
        $(Assert.less(rCub.params.get(3n).subtract(East.value(0.1)).abs(), East.value(1e-3)));

        // custom with active parameter bounds: true slope is 3.0, cap upper bound at 2.0
        const customLin = East.function([FloatType, VectorType(FloatType), VectorType(FloatType)], FloatType, ($, xv, p, _f) => {
            return $.return(p.get(0n).add(p.get(1n).multiply(xv)));
        });
        const rBnd = $.let(Scipy.curveFit(
            variant("custom", {
                fn: customLin,
                n_params: 2n,
                param_bounds: variant("some", { lower: new Float64Array([0.0, 0.0]), upper: new Float64Array([10.0, 2.0]) }),
                fixed_params: variant("none", null),
            }),
            x,
            new Float64Array(xs.map(v => 1.0 + 3.0 * v)),
            { max_iter: variant("some", 5000n), initial_guess: variant("some", new Float64Array([1.0, 1.0])) },
        ));
        $(Assert.equal(rBnd.success, true));
        $(Assert.lessEqual(rBnd.params.get(1n), East.value(2.0001)));
        $(Assert.greater(rBnd.params.get(1n), East.value(1.95)));
    });

    test("hardened: optimize_minimize solves 2D Rosenbrock across all 5 methods", $ => {
        const rosenbrock = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            const t1 = $.let(East.value(1.0).subtract(x0));
            const t2 = $.let(x1.subtract(x0.multiply(x0)));
            return $.return(t1.multiply(t1).add(East.value(100.0).multiply(t2.multiply(t2))));
        });
        const x0 = $.let(new Float64Array([-1.2, 1.0]));

        const methods = [
            variant("l_bfgs_b" as const, null),
            variant("bfgs" as const, null),
            variant("cg" as const, null),
            variant("nelder_mead" as const, null),
            variant("powell" as const, null),
        ];
        for (const m of methods) {
            const res = $.let(Scipy.optimizeMinimize(rosenbrock, x0, {
                method: variant("some", m),
                max_iter: variant("some", 2000n),
                tol: variant("some", 1e-4),
            }));
            $(Assert.equal(res.success, true));
            $(Assert.less(res.fun, East.value(1e-3)));
            $(Assert.less(res.x.get(0n).subtract(East.value(1.0)).abs(), East.value(0.05)));
            $(Assert.less(res.x.get(1n).subtract(East.value(1.0)).abs(), East.value(0.05)));
        }
    });

    test("hardened: optimize_dual_annealing solves genuinely multi-modal 2D Rastrigin", $ => {
        const rastrigin = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            const twoPi = $.let(East.value(2.0 * Math.PI));
            const term0 = $.let(x0.multiply(x0).subtract(East.value(10.0).multiply(twoPi.multiply(x0).cos())));
            const term1 = $.let(x1.multiply(x1).subtract(East.value(10.0).multiply(twoPi.multiply(x1).cos())));
            return $.return(East.value(20.0).add(term0).add(term1));
        });
        const bounds = $.let({
            lower: new Float64Array([-5.12, -5.12]),
            upper: new Float64Array([5.12, 5.12]),
        });
        const res = $.let(Scipy.optimizeDualAnnealing(rastrigin, variant("none", null), bounds, {
            maxfun: variant("none", null),
            maxiter: variant("some", 500n),
            initial_temp: variant("none", null),
            restart_temp_ratio: variant("none", null),
            visit: variant("none", null),
            accept: variant("none", null),
            seed: variant("some", 42n),
            no_local_search: variant("none", null),
        }));
        $(Assert.equal(res.success, true));
        $(Assert.less(res.fun, East.value(1e-2)));
        $(Assert.less(res.x.get(0n).abs(), East.value(0.1)));
        $(Assert.less(res.x.get(1n).abs(), East.value(0.1)));
    });

    test("hardened: stats_percentile, stats_iqr, stats_median, stats_mad, stats_robust, and constant stats_describe", $ => {
        // Unsorted skewed sample: sorted = [1, 2, 4, 7, 10, 15, 20, 40, 100]
        // median = 10, Q1 = 4, Q3 = 20, IQR = 16, |x - 10| sorted = [0, 3, 5, 6, 8, 9, 10, 30, 90] => MAD = 8
        const sample = $.let(new Float64Array([15.0, 1.0, 100.0, 4.0, 20.0, 2.0, 40.0, 10.0, 7.0]));

        const pcts = $.let(Scipy.statsPercentile(sample, new Float64Array([0.0, 25.0, 50.0, 75.0, 100.0])));
        $(Assert.equal(pcts.length(), 5n));
        $(Assert.less(pcts.get(0n).subtract(1.0).abs(), East.value(1e-9)));
        $(Assert.less(pcts.get(1n).subtract(4.0).abs(), East.value(1e-9)));
        $(Assert.less(pcts.get(2n).subtract(10.0).abs(), East.value(1e-9)));
        $(Assert.less(pcts.get(3n).subtract(20.0).abs(), East.value(1e-9)));
        $(Assert.less(pcts.get(4n).subtract(100.0).abs(), East.value(1e-9)));

        $(Assert.less(Scipy.statsMedian(sample).subtract(10.0).abs(), East.value(1e-9)));
        $(Assert.less(Scipy.statsIqr(sample).subtract(16.0).abs(), East.value(1e-9)));
        $(Assert.less(Scipy.statsMad(sample).subtract(8.0).abs(), East.value(1e-9)));

        const rob = $.let(Scipy.statsRobust(sample));
        $(Assert.less(rob.median.subtract(10.0).abs(), East.value(1e-9)));
        $(Assert.less(rob.q1.subtract(4.0).abs(), East.value(1e-9)));
        $(Assert.less(rob.q3.subtract(20.0).abs(), East.value(1e-9)));
        $(Assert.less(rob.iqr.subtract(16.0).abs(), East.value(1e-9)));
        $(Assert.less(rob.mad.subtract(8.0).abs(), East.value(1e-9)));

        // Constant sample: skewness and kurtosis are NaN on both scipy and east-c
        const constant = $.let(new Float64Array([5.0, 5.0, 5.0, 5.0, 5.0]));
        const desc = $.let(Scipy.statsDescribe(constant));
        $(Assert.equal(desc.count, 5n));
        $(Assert.equal(desc.mean, East.value(5.0)));
        $(Assert.equal(desc.variance, East.value(0.0)));
        $(Assert.equal(desc.skewness, East.value(NaN)));
        $(Assert.equal(desc.kurtosis, East.value(NaN)));
    });

    test("hardened: histogram density integral, all 7 bin methods, range, weights, and invalid combo error", $ => {
        const data = $.let(new Float64Array([
            0.2, 0.5, 0.8, 1.1, 1.4, 1.9, 2.0, 2.2, 2.5, 2.9,
            3.1, 3.3, 3.8, 4.1, 4.4, 4.9, 5.5, 6.2, 7.8, 9.5,
        ]));

        // Density mode: sum(counts[i] * (edges[i+1] - edges[i])) == 1.0
        const hDens = $.let(Scipy.histogram(data, {
            bins: variant("some", 5n),
            bin_method: variant("none", null),
            range_min: variant("some", 0.0),
            range_max: variant("some", 10.0),
            density: variant("some", true),
            weights: variant("none", null),
        }));
        $(Assert.equal(hDens.counts.length(), 5n));
        $(Assert.equal(hDens.bin_edges.length(), 6n));
        const area = $.let(0.0);
        $.for(East.Array.range(0n, 5n), ($, i) => {
            const w = $.let(hDens.bin_edges.get(i.add(1n)).subtract(hDens.bin_edges.get(i)));
            $.assign(area, area.add(hDens.counts.get(i).multiply(w)));
        });
        $(Assert.less(area.subtract(1.0).abs(), East.value(1e-9)));

        // All 7 automatic bin_method variants
        for (const bm of ["auto", "fd", "sturges", "scott", "rice", "sqrt", "doane"] as const) {
            const h = $.let(Scipy.histogram(data, {
                bins: variant("none", null),
                bin_method: variant("some", variant(bm, null)),
                range_min: variant("none", null),
                range_max: variant("none", null),
                density: variant("some", false),
                weights: variant("none", null),
            }));
            $(Assert.greater(h.counts.length(), 0n));
            $(Assert.equal(h.bin_edges.length(), h.counts.length().add(1n)));
            const total = $.let(0.0);
            $.for(East.Array.range(0n, h.counts.length()), ($, i) => {
                $.assign(total, total.add(h.counts.get(i)));
            });
            $(Assert.less(total.subtract(20.0).abs(), East.value(1e-9)));
        }

        // Weighted histogram
        const w = $.let(new Float64Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]));
        const hW = $.let(Scipy.histogram(data, {
            bins: variant("some", 2n),
            bin_method: variant("none", null),
            range_min: variant("some", 0.0),
            range_max: variant("some", 10.0),
            density: variant("some", false),
            weights: variant("some", w),
        }));
        // Values in [0, 5): first 10 have w=1, next 6 (3.1..4.9) have w=2 => 22; [5, 10]: 4*2 = 8
        $(Assert.less(hW.counts.get(0n).subtract(22.0).abs(), East.value(1e-9)));
        $(Assert.less(hW.counts.get(1n).subtract(8.0).abs(), East.value(1e-9)));

        // Automatic bin_method + weights is rejected by numpy/east-c
        $(Assert.throws(Scipy.histogram(data, {
            bins: variant("none", null),
            bin_method: variant("some", variant("auto", null)),
            range_min: variant("none", null),
            range_max: variant("none", null),
            density: variant("some", false),
            weights: variant("some", w),
        }), /weight|estimator|bins|method/i));
    });

    test("hardened: KDE bandwidth rules (scott, silverman, scalar) and weighted peak shift", $ => {
        const data = $.let(new Float64Array([0.0, 0.2, 0.4, 0.6, 0.8, 1.0, 3.0, 3.2, 3.4, 3.6]));
        const kScott = $.let(Scipy.kdeFit(data, {
            bandwidth: variant("some", variant("scott", null)),
            bandwidth_scalar: variant("none", null),
            weights: variant("none", null),
        }));
        const kSilv = $.let(Scipy.kdeFit(data, {
            bandwidth: variant("some", variant("silverman", null)),
            bandwidth_scalar: variant("none", null),
            weights: variant("none", null),
        }));
        const kScal = $.let(Scipy.kdeFit(data, {
            bandwidth: variant("none", null),
            bandwidth_scalar: variant("some", 0.5),
            weights: variant("none", null),
        }));
        // Exact scott / silverman bandwidths for 1D n=10: n^(-1/5) vs (n*3/4)^(-1/5)
        const expectedScott = Math.pow(10, -0.2);
        const expectedSilv = Math.pow(10 * 0.75, -0.2);
        $(Assert.less(kScott.unwrap("scipy_kde").metadata.bandwidth.subtract(expectedScott).abs(), East.value(1e-6)));
        $(Assert.less(kSilv.unwrap("scipy_kde").metadata.bandwidth.subtract(expectedSilv).abs(), East.value(1e-6)));
        $(Assert.less(kScal.unwrap("scipy_kde").metadata.bandwidth.subtract(0.5).abs(), East.value(1e-6)));

        // Heavy weights on the right cluster shift density peak from ~0.5 to ~3.3
        const kW = $.let(Scipy.kdeFit(data, {
            bandwidth: variant("none", null),
            bandwidth_scalar: variant("some", 0.4),
            weights: variant("some", new Float64Array([1, 1, 1, 1, 1, 1, 20, 20, 20, 20])),
        }));
        const ev = $.let(Scipy.kdeEvaluate(kW, new Float64Array([0.5, 3.3])));
        $(Assert.greater(ev.get(1n), ev.get(0n).multiply(3.0)));
    });

    test("hardened: interpolate_1d extrapolation, unsorted/non-uniform knots, interchange linear/quadratic, duplicate error", $ => {
        // Interchange for linear & quadratic from PORTABLE_FIXTURE
        for (const sec of [PORTABLE_FIXTURE.scipy.interp1d_linear, PORTABLE_FIXTURE.scipy.interp1d_quadratic]) {
            const blob = $.const(variant("scipy_interp_1d", {
                data: decodeBase64(sec.data),
                kind: variant(sec.kind, null),
            }), Scipy.Types.ModelBlobType);
            const ev = $.let(Scipy.interpolate1dPredict(blob, new Float64Array(sec.x_query)));
            sec.y_eval.forEach((expected, i) => {
                $(Assert.less(ev.get(BigInt(i)).subtract(East.value(expected)).abs(), East.value(1e-6)));
            });
        }

        // Unsorted non-uniform knots for y = 2*x + 1 + extrapolation beyond [0, 5]
        const ux = $.let(new Float64Array([5.0, 0.0, 2.5, 1.0, 3.2]));
        const uy = $.let(new Float64Array([11.0, 1.0, 6.0, 3.0, 7.4]));
        const linM = $.let(Scipy.interpolate1dFit(ux, uy, { kind: variant("some", variant("linear", null)) }));
        const ext = $.let(Scipy.interpolate1dPredict(linM, new Float64Array([-2.0, 1.5, 7.0])));
        $(Assert.less(ext.get(0n).subtract(-3.0).abs(), East.value(1e-6)));
        $(Assert.less(ext.get(1n).subtract(4.0).abs(), East.value(1e-6)));
        $(Assert.less(ext.get(2n).subtract(15.0).abs(), East.value(1e-6)));

        // Duplicate x knots rejected on both runners
        $(Assert.throws(Scipy.interpolate1dFit(
            new Float64Array([0.0, 1.0, 1.0, 2.0]),
            new Float64Array([0.0, 1.0, 2.0, 4.0]),
            { kind: variant("some", variant("cubic", null)) },
        ), /duplicate|distinct|strictly|unique|singular|knot/i));
    });

    test("hardened: minimize_quadratic with non-diagonal SPD 3x3 A and nonzero constant c", $ => {
        // A = [[4, 1, 0], [1, 3, 1], [0, 1, 2]] (SPD), b = [-5, -6, -5], c = 5.0
        // Exact solution: A x* = -b => x* = [1, 1, 2], fun* = 0.5*x*'Ax* + b'x* + c = -5.5
        const A = $.let(East.Matrix.fromArray([
            [4.0, 1.0, 0.0],
            [1.0, 3.0, 1.0],
            [0.0, 1.0, 2.0],
        ]));
        const b = $.let(new Float64Array([-5.0, -6.0, -5.0]));
        const x0 = $.let(new Float64Array([-3.0, 4.0, -2.0]));
        const res = $.let(Scipy.optimizeMinimizeQuadratic(
            x0,
            { A, b, c: 5.0 },
            { method: variant("some", variant("l_bfgs_b", null)), max_iter: variant("some", 200n), tol: variant("some", 1e-8) },
        ));
        $(Assert.equal(res.success, true));
        $(Assert.less(res.x.get(0n).subtract(1.0).abs(), East.value(1e-5)));
        $(Assert.less(res.x.get(1n).subtract(1.0).abs(), East.value(1e-5)));
        $(Assert.less(res.x.get(2n).subtract(2.0).abs(), East.value(1e-5)));
        $(Assert.less(res.fun.subtract(-5.5).abs(), East.value(1e-6)));
    });

    test("hardened: minimize and curve_fit non-convergence (max_iter=1), closure errors, bounds safety, and fixed_params", $ => {
        // Rosenbrock with max_iter=1 must report success=false (never false success=true)
        const rosen = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            const t1 = $.let(East.value(1.0).subtract(x0));
            const t2 = $.let(x1.subtract(x0.multiply(x0)));
            return $.return(t1.multiply(t1).add(East.value(100.0).multiply(t2.multiply(t2))));
        });
        for (const m of ["l_bfgs_b", "bfgs", "cg", "nelder_mead"] as const) {
            const nc = $.let(Scipy.optimizeMinimize(rosen, new Float64Array([-1.2, 1.0]), {
                method: variant("some", variant(m, null)),
                max_iter: variant("some", 1n),
                tol: variant("some", 1e-10),
            }));
            $(Assert.equal(nc.success, false));
        }

        // Empty x0 throws on both runners
        $(Assert.throws(Scipy.optimizeMinimize(rosen, new Float64Array([]), {
            method: variant("some", variant("l_bfgs_b", null)),
            max_iter: variant("some", 10n),
            tol: variant("some", 1e-6),
        }), /x0|empty/i));

        // Closure failure propagates out of optimizeMinimize
        const boomObj = East.function([VectorType(FloatType)], FloatType, ($, _x) => {
            $(Assert.fail("scipy_min_boom"));
            return $.return(0.0);
        });
        $(Assert.throws(Scipy.optimizeMinimize(boomObj, new Float64Array([1.0]), {
            method: variant("some", variant("l_bfgs_b", null)),
            max_iter: variant("some", 20n),
            tol: variant("some", 1e-6),
        }), /scipy_min_boom/));

        // curve_fit with max_iter=1 on nonlinear logistic reports success=false
        const xs = [0, 1, 2, 3, 4, 5, 6];
        const x = $.let(new Float64Array(xs));
        const yLog = $.let(new Float64Array(xs.map(v => 10.0 / (1.0 + Math.exp(-1.2 * (v - 3.0))))));
        const cfNc = $.let(Scipy.curveFit(variant("logistic", null), x, yLog, {
            max_iter: variant("some", 1n),
            initial_guess: variant("some", new Float64Array([1.0, 0.1, 0.0])),
        }));
        $(Assert.equal(cfNc.success, false));

        // Bounded custom curve_fit must NEVER call closure outside bounds AND must pass fixed_params
        const boundedFn = East.function([FloatType, VectorType(FloatType), VectorType(FloatType)], FloatType, ($, xv, p, fixed) => {
            const p0 = $.let(p.get(0n));
            const p1 = $.let(p.get(1n));
            $(Assert.greaterEqual(p0, East.value(-1e-9)));
            $(Assert.lessEqual(p0, East.value(5.0 + 1e-9)));
            $(Assert.greaterEqual(p1, East.value(0.5 - 1e-9)));
            $(Assert.lessEqual(p1, East.value(2.0 + 1e-9)));
            return $.return(fixed.get(0n).add(p0.multiply(xv)).add(p1.multiply(xv).multiply(xv)));
        });
        const yFixed = $.let(new Float64Array(xs.map(v => 4.0 + 1.5 * v + 1.2 * v * v)));
        const cfFixed = $.let(Scipy.curveFit(
            variant("custom", {
                fn: boundedFn,
                n_params: 2n,
                param_bounds: variant("some", { lower: new Float64Array([0.0, 0.5]), upper: new Float64Array([5.0, 2.0]) }),
                fixed_params: variant("some", new Float64Array([4.0])),
            }),
            x,
            yFixed,
            { max_iter: variant("some", 5000n), initial_guess: variant("some", new Float64Array([1.0, 1.0])) },
        ));
        $(Assert.equal(cfFixed.success, true));
        $(Assert.less(cfFixed.params.get(0n).subtract(1.5).abs(), East.value(1e-3)));
        $(Assert.less(cfFixed.params.get(1n).subtract(1.2).abs(), East.value(1e-3)));

        // Custom curve_fit closure failure propagates
        const boomCurve = East.function([FloatType, VectorType(FloatType), VectorType(FloatType)], FloatType, ($, _xv, _p, _f) => {
            $(Assert.fail("scipy_curve_boom"));
            return $.return(0.0);
        });
        $(Assert.throws(Scipy.curveFit(
            variant("custom", {
                fn: boomCurve,
                n_params: 1n,
                param_bounds: variant("none", null),
                fixed_params: variant("none", null),
            }),
            x,
            yFixed,
            { max_iter: variant("some", 100n), initial_guess: variant("some", new Float64Array([1.0])) },
        ), /scipy_curve_boom/));
    });

    test("hardened: dual_annealing off-center Rastrigin, visit=1.35, maxfun budget, degenerate bound, no_local_search, determinism", $ => {
        // Shifted Rastrigin with optimum at (1.7, -2.3) in asymmetric box [-4, 6] x [-5, 3]
        const shiftedRast = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const d0 = $.let(x.get(0n).subtract(1.7));
            const d1 = $.let(x.get(1n).add(2.3));
            const twoPi = $.let(East.value(2.0 * Math.PI));
            const t0 = $.let(d0.multiply(d0).subtract(East.value(10.0).multiply(twoPi.multiply(d0).cos())));
            const t1 = $.let(d1.multiply(d1).subtract(East.value(10.0).multiply(twoPi.multiply(d1).cos())));
            return $.return(East.value(20.0).add(t0).add(t1));
        });
        const bounds = $.let({
            lower: new Float64Array([-4.0, -5.0]),
            upper: new Float64Array([6.0, 3.0]),
        });
        const r1 = $.let(Scipy.optimizeDualAnnealing(shiftedRast, variant("some", new Float64Array([-3.0, 2.0])), bounds, {
            maxfun: variant("none", null),
            maxiter: variant("some", 400n),
            initial_temp: variant("none", null),
            restart_temp_ratio: variant("none", null),
            visit: variant("none", null),
            accept: variant("none", null),
            seed: variant("some", 17n),
            no_local_search: variant("none", null),
        }));
        $(Assert.equal(r1.success, true));
        $(Assert.less(r1.fun, East.value(0.1)));
        $(Assert.less(r1.x.get(0n).subtract(1.7).abs(), East.value(0.15)));
        $(Assert.less(r1.x.get(1n).add(2.3).abs(), East.value(0.15)));

        // Same seed produces identical result
        const r2 = $.let(Scipy.optimizeDualAnnealing(shiftedRast, variant("some", new Float64Array([-3.0, 2.0])), bounds, {
            maxfun: variant("none", null),
            maxiter: variant("some", 400n),
            initial_temp: variant("none", null),
            restart_temp_ratio: variant("none", null),
            visit: variant("none", null),
            accept: variant("none", null),
            seed: variant("some", 17n),
            no_local_search: variant("none", null),
        }));
        $(Assert.equal(r1.fun, r2.fun));

        // visit = 1.35 exercises the visit <= 1.4 Euler reflection branch cleanly on both runners
        const shiftedBowl = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const d0 = $.let(x.get(0n).subtract(1.2));
            const d1 = $.let(x.get(1n).add(0.8));
            const bowl = $.let(d0.multiply(d0).add(d1.multiply(d1)));
            const ripple = $.let(East.value(0.3).multiply(East.value(1.0).subtract(d0.multiply(3.0).cos())));
            return $.return(bowl.add(ripple));
        });
        const rVisit = $.let(Scipy.optimizeDualAnnealing(shiftedBowl, variant("some", new Float64Array([-2.5, 2.0])), bounds, {
            maxfun: variant("none", null),
            maxiter: variant("some", 200n),
            initial_temp: variant("none", null),
            restart_temp_ratio: variant("none", null),
            visit: variant("some", 1.35),
            accept: variant("none", null),
            seed: variant("some", 19n),
            no_local_search: variant("none", null),
        }));
        $(Assert.equal(rVisit.success, true));
        $(Assert.less(rVisit.fun, East.value(1e-3)));
        $(Assert.less(rVisit.x.get(0n).subtract(1.2).abs(), East.value(0.05)));
        $(Assert.less(rVisit.x.get(1n).add(0.8).abs(), East.value(0.05)));

        // maxfun budget enforcement + no_local_search
        const quadFix = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const d0 = $.let(x.get(0n).subtract(1.0));
            const d1 = $.let(x.get(1n));
            return $.return(d0.multiply(d0).add(d1.multiply(d1)));
        });
        const rCap = $.let(Scipy.optimizeDualAnnealing(
            quadFix,
            variant("none", null),
            { lower: new Float64Array([-3.0, -3.0]), upper: new Float64Array([3.0, 3.0]) },
            {
                maxfun: variant("some", 50n),
                maxiter: variant("some", 500n),
                initial_temp: variant("none", null),
                restart_temp_ratio: variant("none", null),
                visit: variant("none", null),
                accept: variant("none", null),
                seed: variant("some", 9n),
                no_local_search: variant("some", true),
            },
        ));
        $(Assert.lessEqual(rCap.nfev, 80n));

        // Degenerate bounds (lower == upper) are rejected consistently on both SciPy and east-c
        $(Assert.throws(Scipy.optimizeDualAnnealing(
            quadFix,
            variant("none", null),
            { lower: new Float64Array([-3.0, 1.5]), upper: new Float64Array([3.0, 1.5]) },
            {
                maxfun: variant("some", 50n),
                maxiter: variant("some", 50n),
                initial_temp: variant("none", null),
                restart_temp_ratio: variant("none", null),
                visit: variant("none", null),
                accept: variant("none", null),
                seed: variant("some", 9n),
                no_local_search: variant("some", true),
            },
        ), /bounds|min < max|lower < upper/i));
    });
}, { exportOnly: true });
