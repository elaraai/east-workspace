/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * MADS platform function tests
 *
 * These tests use describeEast following east-node conventions.
 * Tests compile East functions and run them to validate platform function behavior.
 *
 * Note: These tests require PyNomadBBO to be installed in the Python environment.
 * The tests define East functions that call MADS optimization and verify results.
 */
import {ArrayType, East, FloatType, variant, VectorType} from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { MADS, MADSConstraintType } from "@elaraai/east-py-datascience";
import * as ex from "./mads.examples.js";

describeEast("MADS platform functions", (test) => {

    Assert.examples(test, { madsOptimizeProcessParams: ex.madsOptimizeProcessParams, madsOptimizeWithConstraints: ex.madsOptimizeWithConstraints, madsOptimizeWithBounds: ex.madsOptimizeWithBounds });

    test("optimize minimizes sum of squares", $ => {
        // Define objective: minimize sum of squares (minimum at origin)
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            // x[0]^2 + x[1]^2 + x[2]^2
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            const x2 = $.let(x.get(2n));
            return $.return(
                x0.multiply(x0)
                    .add(x1.multiply(x1))
                    .add(x2.multiply(x2))
            );
        });

        // Starting point
        const x0 = $.let(new Float64Array([0.71, 0.51, 0.51]));

        // Bounds
        const bounds = $.let({
            lower: new Float64Array([-1.0, -1.0, -1.0]),
            upper: new Float64Array([1.0, 1.0, 1.0]),
        });

        // Config
        const config = $.let({
            max_bb_eval: variant('some', 100n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 42n),
        });

        // Run optimization
        const result = $.let(MADS.optimize(objective, x0, bounds, variant('none', null), config));

        // Verify tight convergence to origin (0, 0, 0)
        $(Assert.less(result.f_best, East.value(1e-3)));
        $(Assert.equal(result.success, true));
        $(Assert.greater(result.bb_eval, 0n));
        $(Assert.lessEqual(result.bb_eval, 100n));
        $(Assert.equal(result.x_best.length(), 3n));
        $(Assert.less(result.x_best.get(0n).abs(), East.value(0.05)));
        $(Assert.less(result.x_best.get(1n).abs(), East.value(0.05)));
        $(Assert.less(result.x_best.get(2n).abs(), East.value(0.05)));
    });

    test("optimize with constraints", $ => {
        // Minimize x[0] subject to x[0]^2 + x[1]^2 >= 1 (outside unit circle)
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(0n));
        });

        // Constraint: 1 - x[0]^2 - x[1]^2 <= 0 (must be outside unit circle)
        const constraint = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(
                East.value(1.0)
                    .subtract(x0.multiply(x0))
                    .subtract(x1.multiply(x1))
            );
        });

        const x0 = $.let(new Float64Array([2.0, 0.0]));
        const bounds = $.let({
            lower: new Float64Array([-5.0, -5.0]),
            upper: new Float64Array([5.0, 5.0]),
        });

        // Use extreme barrier constraint
        const constraints = $.let([variant('eb', constraint)], ArrayType(MADSConstraintType));

        const config = $.let({
            max_bb_eval: variant('some', 200n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 42n),
        });

        const result = $.let(MADS.optimize(objective, x0, bounds, variant('some', constraints), config));

        // The minimum of x[0] on the unit circle boundary is -1, and x[0] in [-5, 5] is actually -5!
        // Note: domain is [-5, 5]^2 and constraint is x[0]^2 + x[1]^2 >= 1, so the true global minimum
        // is at x[0] = -5 (f_best = -5) because (-5, 0) is outside the unit circle!
        $(Assert.equal(result.success, true));
        $(Assert.less(result.f_best, East.value(-4.5)));
        // Verify constraint satisfaction: 1 - x0^2 - x1^2 <= 1e-6
        const rx0 = $.let(result.x_best.get(0n));
        const rx1 = $.let(result.x_best.get(1n));
        $(Assert.greaterEqual(rx0.multiply(rx0).add(rx1.multiply(rx1)), East.value(1.0 - 1e-6)));
    });

    test("optimize respects seed for reproducibility", $ => {
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            return $.return(x0.multiply(x0));
        });

        const x0 = $.let(new Float64Array([0.5]));
        const bounds = $.let({
            lower: new Float64Array([-1.0]),
            upper: new Float64Array([1.0]),
        });

        const config = $.let({
            max_bb_eval: variant('some', 50n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 123n),
        });

        // Run twice with same seed
        const result1 = $.let(MADS.optimize(objective, x0, bounds, variant('none', null), config));
        const result2 = $.let(MADS.optimize(objective, x0, bounds, variant('none', null), config));

        // Results should be identical with same seed
        $(Assert.equal(result1.f_best, result2.f_best));
        $(Assert.equal(result1.bb_eval, result2.bb_eval));
        $(Assert.equal(result1.x_best.get(0n), result2.x_best.get(0n)));
    });

    test("optimize with progressive barrier constraint", $ => {
        // Minimize x[0] subject to x[0] >= 0.5 (using PB constraint)
        // Constraint: 0.5 - x[0] <= 0
        // Minimum is at x[0] = 0.5
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(0n));
        });

        const constraint = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(East.value(0.5).subtract(x.get(0n)));
        });

        const x0 = $.let(new Float64Array([1.0]));
        const bounds = $.let({
            lower: new Float64Array([0.0]),
            upper: new Float64Array([2.0]),
        });

        // Use progressive barrier constraint (allows temporary violations)
        const constraints = $.let([variant('pb', constraint)], ArrayType(MADSConstraintType));

        const config = $.let({
            max_bb_eval: variant('some', 100n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 42n),
        });

        const result = $.let(MADS.optimize(objective, x0, bounds, variant('some', constraints), config));

        // Should find minimum at x = 0.5, f = 0.5 within tight tolerance and feasible
        $(Assert.equal(result.success, true));
        $(Assert.greaterEqual(result.x_best.get(0n), East.value(0.5 - 1e-6)));
        $(Assert.less(result.f_best, East.value(0.51)));
    });

    test("optimize with multiple constraints", $ => {
        // Minimize -x[0] - x[1] (maximize x[0] + x[1])
        // Subject to: x[0]^2 + x[1]^2 <= 1 (inside unit circle)
        //             x[0] >= 0, x[1] >= 0 (first quadrant)
        // Optimum at (1/sqrt(2), 1/sqrt(2)) ≈ (0.707, 0.707) with f ≈ -1.414
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.negate().subtract(x1));
        });

        // Constraint 1: x[0]^2 + x[1]^2 - 1 <= 0 (inside unit circle)
        const c1 = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.multiply(x0).add(x1.multiply(x1)).subtract(1.0));
        });

        // Constraint 2: -x[0] <= 0 (x[0] >= 0)
        const c2 = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(0n).negate());
        });

        // Constraint 3: -x[1] <= 0 (x[1] >= 0)
        const c3 = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(1n).negate());
        });

        const x0 = $.let(new Float64Array([0.5, 0.5]));
        const bounds = $.let({
            lower: new Float64Array([-1.0, -1.0]),
            upper: new Float64Array([1.0, 1.0]),
        });

        // Mix of eb and pb constraints
        const constraints = $.let([
            variant('eb', c1),  // Unit circle - extreme barrier
            variant('eb', c2),  // x >= 0 - extreme barrier
            variant('eb', c3),  // y >= 0 - extreme barrier
        ], ArrayType(MADSConstraintType));

        const config = $.let({
            max_bb_eval: variant('some', 300n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 42n),
        });

        const result = $.let(MADS.optimize(objective, x0, bounds, variant('some', constraints), config));

        // True optimum at (1/sqrt(2), 1/sqrt(2)) ≈ (0.7071, 0.7071) with f ≈ -1.4142
        $(Assert.equal(result.success, true));
        $(Assert.less(result.f_best, East.value(-1.40)));
        const mx0 = $.let(result.x_best.get(0n));
        const mx1 = $.let(result.x_best.get(1n));
        $(Assert.lessEqual(mx0.multiply(mx0).add(mx1.multiply(mx1)), East.value(1.0 + 1e-6)));
        $(Assert.greaterEqual(mx0, East.value(-1e-6)));
        $(Assert.greaterEqual(mx1, East.value(-1e-6)));
    });

    test("optimize with mixed eb and pb constraints", $ => {
        // Minimize x[0] + x[1]
        // Subject to: x[0]^2 + x[1]^2 >= 0.25 (outside small circle) - EB strict
        //             x[0] + x[1] <= 2 (sum constraint) - PB relaxed
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.add(x1));
        });

        // EB constraint: 0.25 - x[0]^2 - x[1]^2 <= 0 (outside circle of radius 0.5)
        const c_eb = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(East.value(0.25).subtract(x0.multiply(x0)).subtract(x1.multiply(x1)));
        });

        // PB constraint: x[0] + x[1] - 2 <= 0 (sum <= 2)
        const c_pb = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.add(x1).subtract(2.0));
        });

        const x0 = $.let(new Float64Array([1.0, 0.0]));
        const bounds = $.let({
            lower: new Float64Array([-2.0, -2.0]),
            upper: new Float64Array([2.0, 2.0]),
        });

        const constraints = $.let([
            variant('eb', c_eb),  // Must be outside small circle
            variant('pb', c_pb),  // Soft constraint on sum
        ], ArrayType(MADSConstraintType));

        const config = $.let({
            max_bb_eval: variant('some', 200n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 42n),
        });

        const result = $.let(MADS.optimize(objective, x0, bounds, variant('some', constraints), config));

        // True optimum on [-2, 2]^2 outside radius 0.5 circle with x0+x1 <= 2 is at (-2, -2) => f = -4.0!
        $(Assert.equal(result.success, true));
        $(Assert.less(result.f_best, East.value(-3.8)));
        const ex0 = $.let(result.x_best.get(0n));
        const ex1 = $.let(result.x_best.get(1n));
        $(Assert.greaterEqual(ex0.multiply(ex0).add(ex1.multiply(ex1)), East.value(0.25 - 1e-6)));
        $(Assert.lessEqual(ex0.add(ex1), East.value(2.0 + 1e-6)));
    });

    test("optimize covers all direction_type variants and mesh size options", $ => {
        // Shifted 2D quadratic minimum at (0.3, -0.4), f_min = 0
        const objective = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const dx = $.let(x.get(0n).subtract(0.3));
            const dy = $.let(x.get(1n).add(0.4));
            return $.return(dx.multiply(dx).add(dy.multiply(dy)));
        });
        const x0 = $.let(new Float64Array([-0.5, 0.6]));
        const bounds = $.let({
            lower: new Float64Array([-2.0, -2.0]),
            upper: new Float64Array([2.0, 2.0]),
        });

        for (const dirTag of ["ortho_2n", "ortho_n_plus_1", "lt_2n", "single"] as const) {
            const cfg = $.let({
                max_bb_eval: variant('some', 150n),
                display_degree: variant('some', 0n),
                direction_type: variant('some', variant(dirTag, null)),
                initial_mesh_size: variant('some', 0.25),
                min_mesh_size: variant('some', 1e-4),
                seed: variant('some', 7n),
            });
            const res = $.let(MADS.optimize(objective, x0, bounds, variant('none', null), cfg));
            $(Assert.equal(res.success, true));
            $(Assert.less(res.f_best, East.value(0.02)));
        }
    });

    test("optimize minimizes non-convex 2D Rosenbrock", $ => {
        // Rosenbrock: (1 - x0)^2 + 100 * (x1 - x0^2)^2, global minimum at (1, 1) with f = 0
        const rosenbrock = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            const t1 = $.let(East.value(1.0).subtract(x0));
            const t2 = $.let(x1.subtract(x0.multiply(x0)));
            return $.return(t1.multiply(t1).add(East.value(100.0).multiply(t2.multiply(t2))));
        });
        const x0 = $.let(new Float64Array([-0.5, 0.5]));
        const bounds = $.let({
            lower: new Float64Array([-2.0, -2.0]),
            upper: new Float64Array([2.0, 2.0]),
        });
        const config = $.let({
            max_bb_eval: variant('some', 400n),
            display_degree: variant('some', 0n),
            direction_type: variant('some', variant('ortho_2n', null)),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 42n),
        });
        const result = $.let(MADS.optimize(rosenbrock, x0, bounds, variant('none', null), config));
        $(Assert.equal(result.success, true));
        $(Assert.less(result.f_best, East.value(0.05)));
        $(Assert.less(result.x_best.get(0n).subtract(1.0).abs(), East.value(0.25)));
        $(Assert.less(result.x_best.get(1n).subtract(1.0).abs(), East.value(0.5)));
    });

    test("optimize propagates errors raised by objective closure", $ => {
        const boom = East.function([VectorType(FloatType)], FloatType, ($, _x) => {
            $(Assert.fail("mads_boom_error"));
            return $.return(0.0);
        });
        const x0 = $.let(new Float64Array([0.5]));
        const bounds = $.let({
            lower: new Float64Array([-1.0]),
            upper: new Float64Array([1.0]),
        });
        const config = $.let({
            max_bb_eval: variant('some', 20n),
            display_degree: variant('some', 0n),
            direction_type: variant('none', null),
            initial_mesh_size: variant('none', null),
            min_mesh_size: variant('none', null),
            seed: variant('some', 1n),
        });
        $(Assert.throws(MADS.optimize(boom, x0, bounds, variant('none', null), config), /mads_boom_error/));
    });

    test("hardened: PB recovers feasibility from infeasible x0 while EB fails, infeasible constraints, constraint throw, eval cap, 3D seed", $ => {
        // Minimize (x0 - 0)^2 + (x1 - 0)^2 subject to x0 + x1 - 1 <= 0, starting INFEASIBLE at (3, 3)
        const obj = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const x0 = $.let(x.get(0n));
            const x1 = $.let(x.get(1n));
            return $.return(x0.multiply(x0).add(x1.multiply(x1)));
        });
        const sumLeOne = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(0n).add(x.get(1n)).subtract(1.0));
        });
        const b2 = $.let({ lower: new Float64Array([0.0, 0.0]), upper: new Float64Array([4.0, 4.0]) });
        const cfg = $.let({
            max_bb_eval: variant("some", 200n),
            display_degree: variant("some", 0n),
            direction_type: variant("none", null),
            initial_mesh_size: variant("none", null),
            min_mesh_size: variant("none", null),
            seed: variant("some", 42n),
        });

        // 1. Progressive barrier recovers feasibility starting from infeasible (3, 3) for x0 + x1 <= 1
        const resPbRecover = $.let(MADS.optimize(
            obj,
            new Float64Array([3.0, 3.0]),
            b2,
            variant("some", $.let([variant("pb", sumLeOne)], ArrayType(MADSConstraintType))),
            cfg,
        ));
        $(Assert.equal(resPbRecover.success, true));
        $(Assert.less(resPbRecover.f_best, East.value(0.2)));
        $(Assert.lessEqual(resPbRecover.x_best.get(0n).add(resPbRecover.x_best.get(1n)), East.value(1.0 + 1e-6)));

        // 2. PB vs EB algorithmic distinction on a narrow curved feasible corridor |x1 - sin(3*x0)| <= 0.02:
        //    Starting feasible at (0, 0) toward target (2.0, sin(6.0)):
        //    - PB uses infeasible poll centers along the curve and reaches f_best < 1.5.
        //    - EB rejects all infeasible trial steps and stays trapped near (0, 0) (f_best > 3.0).
        const sin6 = Math.sin(6.0);
        const objCorr = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const d0 = $.let(x.get(0n).subtract(2.0));
            const d1 = $.let(x.get(1n).subtract(sin6));
            return $.return(d0.multiply(d0).add(d1.multiply(d1)));
        });
        const corrHi = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(1n).subtract(x.get(0n).multiply(3.0).sin()).subtract(0.02));
        });
        const corrLo = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            return $.return(x.get(0n).multiply(3.0).sin().subtract(x.get(1n)).subtract(0.02));
        });
        const x0Corr = $.let(new Float64Array([0.0, 0.0]));
        const bCorr = $.let({ lower: new Float64Array([0.0, -1.5]), upper: new Float64Array([2.5, 1.5]) });
        const cfgCorr = $.let({
            max_bb_eval: variant("some", 140n),
            display_degree: variant("some", 0n),
            direction_type: variant("none", null),
            initial_mesh_size: variant("some", 0.1),
            min_mesh_size: variant("none", null),
            seed: variant("some", 42n),
        });
        const resPbCorr = $.let(MADS.optimize(
            objCorr, x0Corr, bCorr,
            variant("some", $.let([variant("pb", corrHi), variant("pb", corrLo)], ArrayType(MADSConstraintType))),
            { ...cfgCorr, seed: variant("some", 13n) },
        ));
        const resEbCorr = $.let(MADS.optimize(
            objCorr, x0Corr, bCorr,
            variant("some", $.let([variant("eb", corrHi), variant("eb", corrLo)], ArrayType(MADSConstraintType))),
            { ...cfgCorr, seed: variant("some", 7n) },
        ));
        $(Assert.equal(resPbCorr.success, true));
        $(Assert.equal(resEbCorr.success, true));
        $(Assert.less(resPbCorr.f_best, East.value(1.5)));
        $(Assert.greater(resEbCorr.f_best, East.value(3.0)));
        $(Assert.less(resPbCorr.f_best, resEbCorr.f_best.subtract(2.0)));

        // Contradictory constraints (x0 <= -1 AND x0 >= 1): no feasible point exists => success=false, x_best non-empty
        const cLeNeg1 = East.function([VectorType(FloatType)], FloatType, ($, x) => $.return(x.get(0n).add(1.0)));
        const cGePos1 = East.function([VectorType(FloatType)], FloatType, ($, x) => $.return(East.value(1.0).subtract(x.get(0n))));
        const resInf = $.let(MADS.optimize(
            obj,
            new Float64Array([0.0, 0.0]),
            { lower: new Float64Array([-2.0, -2.0]), upper: new Float64Array([2.0, 2.0]) },
            variant("some", $.let([variant("pb", cLeNeg1), variant("pb", cGePos1)], ArrayType(MADSConstraintType))),
            { ...cfg, max_bb_eval: variant("some", 40n) },
        ));
        $(Assert.equal(resInf.success, false));
        $(Assert.equal(resInf.x_best.length(), 2n));

        // Constraint closure throw propagates
        const boomCon = East.function([VectorType(FloatType)], FloatType, ($, _x) => {
            $(Assert.fail("mads_con_boom"));
            return $.return(0.0);
        });
        $(Assert.throws(MADS.optimize(
            obj,
            new Float64Array([0.2, 0.2]),
            b2,
            variant("some", $.let([variant("pb", boomCon)], ArrayType(MADSConstraintType))),
            { ...cfg, max_bb_eval: variant("some", 20n) },
        ), /mads_con_boom/));

        // max_bb_eval cap is honored
        const resCap = $.let(MADS.optimize(obj, new Float64Array([2.0, 2.0]), b2, variant("none", null), {
            ...cfg,
            max_bb_eval: variant("some", 12n),
        }));
        $(Assert.lessEqual(resCap.bb_eval, 12n));

        // 3D seeded reproducibility
        const obj3 = East.function([VectorType(FloatType)], FloatType, ($, x) => {
            const d0 = $.let(x.get(0n).subtract(0.7));
            const d1 = $.let(x.get(1n).add(0.4));
            const d2 = $.let(x.get(2n).subtract(1.1));
            return $.return(d0.multiply(d0).add(d1.multiply(d1).multiply(2.0)).add(d2.multiply(d2).multiply(0.5)));
        });
        const b3 = $.let({ lower: new Float64Array([-2.0, -2.0, -2.0]), upper: new Float64Array([2.0, 2.0, 2.0]) });
        const cfg3 = $.let({
            max_bb_eval: variant("some", 100n),
            display_degree: variant("some", 0n),
            direction_type: variant("some", variant("ortho_n_plus_1", null)),
            initial_mesh_size: variant("none", null),
            min_mesh_size: variant("none", null),
            seed: variant("some", 123n),
        });
        const r3a = $.let(MADS.optimize(obj3, new Float64Array([-1.0, 1.0, -1.0]), b3, variant("none", null), cfg3));
        const r3b = $.let(MADS.optimize(obj3, new Float64Array([-1.0, 1.0, -1.0]), b3, variant("none", null), cfg3));
        $(Assert.equal(r3a.f_best, r3b.f_best));
        $(Assert.equal(r3a.bb_eval, r3b.bb_eval));

        // Invalid bounds (lower > upper) rejected on both runners
        $(Assert.throws(MADS.optimize(
            obj,
            new Float64Array([0.0, 0.0]),
            { lower: new Float64Array([2.0, 0.0]), upper: new Float64Array([1.0, 1.0]) },
            variant("none", null),
            cfg,
        ), /bound|lower|upper/i));
    });
}, { exportOnly: true });
