/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Google OR-Tools platform function tests.
 *
 * These tests use describeEast following east-node conventions.
 * Tests compile East functions and export IR for Python execution.
 *
 * Note: These tests require the ortools library to be installed in the Python environment.
 * Install with: pip install ortools
 */
import { East, variant, some, none, ArrayType, BooleanType, DictType, FloatType, IntegerType, StringType, StructType, VectorType, type FloatExpr, type IntegerExpr } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import {
    GoogleOr,
    CpSatModelType,
    CpSatConfigType,
    CpSatModelColumnsType,
    CpSatColumnsConfigType,
    CpSatIntVarType,
    CpSatBoolVarType,
    CpSatIntervalVarType,
    CpSatLinearTermType,
    CpSatConstraintType,
    RoutingModelType,
    RoutingConfigType,
    LinearModelType,
    LinearConfigType,
    LinearModelColumnsType,
    LinearColumnsConfigType,
    LinearLexConfigType,
    LinearLexColumnsModelType,
    LinearLexColumnsPassType,
    LinearLexModelType,
    LinearLexPassType,
} from "@elaraai/east-py-datascience";
import * as cpsatEx from "./google_or.cpsat.examples.js";
import * as routingEx from "./google_or.routing.examples.js";
import * as linearEx from "./google_or.linear.examples.js";
import * as graphEx from "./google_or.graph.examples.js";
import * as ref from "./google_or.reference.generated.js";

// ============================================================================
// Generated workloads: W1-shaped models, built in East from a Park–Miller
// stream (x ← x·48271 mod (2³¹−1)), so both runners build the same model and
// tests/fixtures/make_google_or_reference.py builds it in python to pin the
// answers (google_or.reference.generated.ts).
// ============================================================================

/**
 * An LP in columns of `n` continuous variables: supply rows (8 variables a row,
 * strided, bounded above), demand rows (6 a row, bounded below), period rows
 * (50 a row, bounded above) and resource rows (120 a row, strided, bounded
 * above) — four terms a variable, every variable bounded in [0, 1..5] or
 * unbounded above, a cost in 1..10, minimised.
 */
const generatedLp = East.function([IntegerType, IntegerType], LinearModelColumnsType, ($, n, seed) => {
    const x = $.let(seed);
    const draw = ($b: typeof $, lo: bigint, hi: bigint) => {
        $b.assign(x, x.multiply(48271n).modulo(2147483647n));
        return x.modulo(hi - lo + 1n).add(lo);
    };
    const S = $.let(n.add(7n).divide(8n));
    const D = $.let(n.add(5n).divide(6n));
    const P = $.let(n.add(49n).divide(50n));
    const R = $.let(n.add(119n).divide(120n));

    const varLower = $.let(East.value([], ArrayType(FloatType)));
    const varUpper = $.let(East.value([], ArrayType(FloatType)));
    const varInteger = $.let(East.value([], ArrayType(BooleanType)));
    const objective = $.let(East.value([], ArrayType(FloatType)));
    $.for(East.Array.range(0n, n), ($, k) => {
        $(varLower.pushLast(0.0));
        const ub = $.let(draw($, 1n, 5n).toFloat());
        $(varUpper.pushLast(k.modulo(3n).equal(0n).ifElse(() => East.value(Infinity), () => ub)));
        $(varInteger.pushLast(false));
        $(objective.pushLast(draw($, 1n, 10n).toFloat()));
    });

    const rowLower = $.let(East.value([], ArrayType(FloatType)));
    const rowUpper = $.let(East.value([], ArrayType(FloatType)));
    const rowPtr = $.let(East.value([0n], ArrayType(IntegerType)));
    const colIx = $.let(East.value([], ArrayType(IntegerType)));
    const coeff = $.let(East.value([], ArrayType(IntegerType)).map(($, v) => v.toFloat()));
    const terms = $.let(0n);
    const term = ($b: typeof $, k: IntegerExpr) => {
        $b.if(k.less(n), ($c) => {
            $c(colIx.pushLast(k));
            $c(coeff.pushLast(1.0));
            $c.assign(terms, terms.add(1n));
        });
    };
    // supply: k = s + S·j
    $.for(East.Array.range(0n, S), ($, s) => {
        $(rowLower.pushLast(East.value(-Infinity)));
        $(rowUpper.pushLast(draw($, 20n, 40n).toFloat()));
        $.for(East.Array.range(0n, 8n), ($, j) => term($, $.let(s.add(S.multiply(j)))));
        $(rowPtr.pushLast(terms));
    });
    // demand: k = 6d + j
    $.for(East.Array.range(0n, D), ($, d) => {
        $(rowLower.pushLast(draw($, 1n, 3n).toFloat()));
        $(rowUpper.pushLast(East.value(Infinity)));
        $.for(East.Array.range(0n, 6n), ($, j) => term($, $.let(d.multiply(6n).add(j))));
        $(rowPtr.pushLast(terms));
    });
    // period: k = 50p + j
    $.for(East.Array.range(0n, P), ($, p) => {
        $(rowLower.pushLast(East.value(-Infinity)));
        $(rowUpper.pushLast(draw($, 100n, 200n).toFloat()));
        $.for(East.Array.range(0n, 50n), ($, j) => term($, $.let(p.multiply(50n).add(j))));
        $(rowPtr.pushLast(terms));
    });
    // resource: k = q + R·j
    $.for(East.Array.range(0n, R), ($, q) => {
        $(rowLower.pushLast(East.value(-Infinity)));
        $(rowUpper.pushLast(draw($, 200n, 400n).toFloat()));
        $.for(East.Array.range(0n, 120n), ($, j) => term($, $.let(q.add(R.multiply(j)))));
        $(rowPtr.pushLast(terms));
    });
    return {
        var_lower: East.Vector.fromArray(varLower),
        var_upper: East.Vector.fromArray(varUpper),
        var_integer: East.Vector.fromArray(varInteger),
        row_lower: East.Vector.fromArray(rowLower),
        row_upper: East.Vector.fromArray(rowUpper),
        row_ptr: East.Vector.fromArray(rowPtr),
        col_ix: East.Vector.fromArray(colIx),
        coeff: East.Vector.fromArray(coeff),
        objective: East.Vector.fromArray(objective),
        maximize: false,
    };
});

/** Σ values[i] · ((7919·i mod modulus) + 1), in index order — one IEEE
 *  operation after another on both runners, so a single differing bit shows. */
const weightedSum = East.function([VectorType(FloatType), IntegerType], FloatType, ($, values, modulus) => {
    const acc = $.let(0.0);
    $.for(East.Array.range(0n, values.length()), ($, i) => {
        $.assign(acc, acc.add(values.get(i).multiply(i.multiply(7919n).modulo(modulus).add(1n).toFloat())));
    });
    return acc;
});

/**
 * A CP-SAT assignment of `n` decisions over 5 slots: a boolean a (decision,
 * slot), each decision in exactly one slot; a slot's load — the weighted sum
 * of its decisions, weights 1..9 — an integer variable bounded by the
 * capacity ⌈1.3n⌉; a cost in 1..200,000 a boolean (a range wide enough that each
 * model's optimum is unique, which the reference generator proves — so one seeded
 * worker answers the same assignment on every host) plus 2 a unit of load plus a
 * constant of 7, minimised.
 */
const generatedAssignment = East.function([IntegerType, IntegerType], CpSatModelType, ($, n, seed) => {
    const x = $.let(seed);
    const draw = ($b: typeof $, lo: bigint, hi: bigint) => {
        $b.assign(x, x.multiply(48271n).modulo(2147483647n));
        return x.modulo(hi - lo + 1n).add(lo);
    };
    const M = 5n;
    const cap = $.let(n.multiply(13n).add(9n).divide(10n));
    const intVars = $.let(East.value([], ArrayType(CpSatIntVarType)));
    const boolVars = $.let(East.value([], ArrayType(CpSatBoolVarType)));
    const constraints = $.let(East.value([], ArrayType(CpSatConstraintType)));
    const objTerms = $.let(East.value([], ArrayType(CpSatLinearTermType)));
    const weights = $.let(East.value([], ArrayType(IntegerType)));
    const slotName = (m: IntegerExpr) => East.value("load").concat(East.print(m));
    const boolName = (i: IntegerExpr, m: IntegerExpr) =>
        East.value("x").concat(East.print(i)).concat("_").concat(East.print(m));
    $.for(East.Array.range(0n, M), ($, m) => {
        $(intVars.pushLast({ name: slotName(m), lower_bound: 0n, upper_bound: cap }));
    });
    $.for(East.Array.range(0n, n), ($, i) => {
        $(weights.pushLast(draw($, 1n, 9n)));
        const terms = $.let(East.value([], ArrayType(CpSatLinearTermType)));
        $.for(East.Array.range(0n, M), ($, m) => {
            const name = $.let(boolName(i, m));
            $(boolVars.pushLast({ name }));
            $(terms.pushLast({ var: name, coeff: 1n }));
            $(objTerms.pushLast({ var: name, coeff: draw($, 1n, 200000n) }));
        });
        $(constraints.pushLast(variant('linear', { expr: { terms, constant: 0n }, op: variant('equal', null), rhs: 1n })));
    });
    $.for(East.Array.range(0n, M), ($, m) => {
        const terms = $.let(East.value([], ArrayType(CpSatLinearTermType)));
        $.for(East.Array.range(0n, n), ($, i) => {
            $(terms.pushLast({ var: boolName(i, m), coeff: weights.get(i) }));
        });
        $(terms.pushLast({ var: slotName(m), coeff: -1n }));
        $(constraints.pushLast(variant('linear', { expr: { terms, constant: 0n }, op: variant('equal', null), rhs: 0n })));
        $(objTerms.pushLast({ var: slotName(m), coeff: 2n }));
    });
    return {
        int_vars: intVars,
        bool_vars: boolVars,
        interval_vars: East.value([], ArrayType(CpSatIntervalVarType)),
        constraints,
        objective: some(variant('minimize', { terms: objTerms, constant: 7n })),
    };
});

/** Whether an assignment satisfies every linear constraint of a CP-SAT model,
 *  and the model's objective at it — both recomputed in East, so an answer
 *  under a limit is checked against the model, not the solver. */
const evaluateModel = East.function(
    [CpSatModelType, DictType(StringType, IntegerType)],
    StructType({ satisfied: BooleanType, objective: FloatType }),
    ($, model, assignments) => {
        const satisfied = $.let(true);
        $.for(model.constraints, ($, c) => {
            $.if(c.hasTag('linear'), ($) => {
                const lin = $.let(c.unwrap('linear'));
                const sum = $.let(lin.expr.constant);
                $.for(lin.expr.terms, ($, t) => {
                    $.assign(sum, sum.add(t.coeff.multiply(assignments.get(t.var))));
                });
                const holds = $.let(lin.op.match({
                    equal: () => sum.equal(lin.rhs),
                    not_equal: () => sum.notEqual(lin.rhs),
                    less_equal: () => sum.lessEqual(lin.rhs),
                    greater_equal: () => sum.greaterEqual(lin.rhs),
                }));
                $.if(holds.not(), ($) => { $.assign(satisfied, false); });
            });
        });
        const objective = $.let(0n);
        const expr = $.let(model.objective.unwrap().match({
            minimize: ($, e) => e,
            maximize: ($, e) => e,
        }));
        $.assign(objective, expr.constant);
        $.for(expr.terms, ($, t) => {
            $.assign(objective, objective.add(t.coeff.multiply(assignments.get(t.var))));
        });
        return { satisfied, objective: objective.toFloat() };
    },
);

describeEast("GoogleOr platform functions", (test) => {


    // ========================================================================
    // CP-SAT Tests
    // ========================================================================

    Assert.examples(test, { cpsatScheduleJobs: cpsatEx.cpsatScheduleJobs, cpsatAssignShifts: cpsatEx.cpsatAssignShifts, cpsatSolveAll: cpsatEx.cpsatSolveAll, cpsatSolveWithHints: cpsatEx.cpsatSolveWithHints });

    test("cpsat solves simple integer optimization", $ => {
        // Maximize 2x + 3y subject to x + y <= 10, x,y in [0,10]
        const model = $.let({
            int_vars: [
                { name: "x", lower_bound: 0n, upper_bound: 10n },
                { name: "y", lower_bound: 0n, upper_bound: 10n },
            ],
            bool_vars: [
                { name: "_unused" },
            ],
            interval_vars: [
                { name: "_unused_iv", start: "x", size: "x", end: "x", is_present: variant('none', null) },
            ],
            constraints: [
                variant('linear', {
                    expr: {
                        terms: [
                            { var: "x", coeff: 1n },
                            { var: "y", coeff: 1n },
                        ],
                        constant: 0n,
                    },
                    op: variant('less_equal', null),
                    rhs: 10n,
                }),
            ],
            objective: variant('some', variant('maximize', {
                terms: [
                    { var: "x", coeff: 2n },
                    { var: "y", coeff: 3n },
                ],
                constant: 0n,
            })),
        }, CpSatModelType);

        const config = $.let({
            max_time_seconds: variant('none', null),
            num_workers: variant('none', null),
            log_search_progress: variant('none', null),
            seed: variant('some', 42n),
            max_solutions: variant('none', null),
            relative_gap_limit: variant('none', null),
            absolute_gap_limit: variant('none', null),
            hints: none,
        }, CpSatConfigType);

        const result = $.let(GoogleOr.cpsatSolve(model, config));

        // Objective: maximize 2x + 3y with x+y<=10 -> x=0,y=10 -> 30
        $.match(result.objective_value, {
            some: ($, v) => $(Assert.equal(v, East.value(30.0))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });

        $(Assert.greater(result.wall_time, East.value(0.0)));
    });

    test("cpsat hints are advisory: a suboptimal hint never changes the optimum", $ => {
        // Same model as above (optimum 30 at x=0,y=10). The hint suggests the
        // feasible but suboptimal (x=10, y=0) -> 20, plus an unknown variable
        // and an interval variable - both ignored.
        const model = $.let({
            int_vars: [
                { name: "x", lower_bound: 0n, upper_bound: 10n },
                { name: "y", lower_bound: 0n, upper_bound: 10n },
            ],
            bool_vars: [
                { name: "_unused" },
            ],
            interval_vars: [
                { name: "_unused_iv", start: "x", size: "x", end: "x", is_present: none },
            ],
            constraints: [
                variant('linear', {
                    expr: {
                        terms: [
                            { var: "x", coeff: 1n },
                            { var: "y", coeff: 1n },
                        ],
                        constant: 0n,
                    },
                    op: variant('less_equal', null),
                    rhs: 10n,
                }),
            ],
            objective: variant('some', variant('maximize', {
                terms: [
                    { var: "x", coeff: 2n },
                    { var: "y", coeff: 3n },
                ],
                constant: 0n,
            })),
        }, CpSatModelType);

        const config = $.let({
            max_time_seconds: none,
            num_workers: none,
            log_search_progress: none,
            seed: none,
            max_solutions: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: some([
                { var: "x", value: 10n },
                { var: "y", value: 0n },
                { var: "dropped_out", value: 1n },
                { var: "_unused_iv", value: 0n },
            ]),
        }, CpSatConfigType);

        const result = $.let(GoogleOr.cpsatSolve(model, config));

        $.match(result.objective_value, {
            some: ($, v) => $(Assert.equal(v, East.value(30.0))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });
    });

    test("cpsat all_different constraint", $ => {
        // 3 variables, each in [1,3], all must be different
        // Maximize a + 2b + 3c -> a=1,b=2,c=3 -> 1+4+9 = 14
        const model = $.let({
            int_vars: [
                { name: "a", lower_bound: 1n, upper_bound: 3n },
                { name: "b", lower_bound: 1n, upper_bound: 3n },
                { name: "c", lower_bound: 1n, upper_bound: 3n },
                { name: "_d", lower_bound: 0n, upper_bound: 0n },
            ],
            bool_vars: [
                { name: "_unused" },
            ],
            interval_vars: [
                { name: "_unused_iv", start: "_d", size: "_d", end: "_d", is_present: variant('none', null) },
            ],
            constraints: [
                variant('all_different', {
                    vars: ["a", "b", "c"],
                }),
            ],
            objective: variant('some', variant('maximize', {
                terms: [
                    { var: "a", coeff: 1n },
                    { var: "b", coeff: 2n },
                    { var: "c", coeff: 3n },
                ],
                constant: 0n,
            })),
        }, CpSatModelType);

        const config = $.let({
            max_time_seconds: variant('none', null),
            num_workers: variant('none', null),
            log_search_progress: variant('none', null),
            seed: variant('some', 42n),
            max_solutions: variant('none', null),
            relative_gap_limit: variant('none', null),
            absolute_gap_limit: variant('none', null),
            hints: none,
        }, CpSatConfigType);

        const result = $.let(GoogleOr.cpsatSolve(model, config));

        $.match(result.objective_value, {
            some: ($, v) => $(Assert.equal(v, East.value(14.0))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });
    });

    // ========================================================================
    // Routing Tests
    // ========================================================================

    Assert.examples(test, { routingSolveVRP: routingEx.routingSolveVRP, routingSolveWithTimeWindows: routingEx.routingSolveWithTimeWindows, routingSolvePickupDelivery: routingEx.routingSolvePickupDelivery });

    test("routing solves simple TSP", $ => {
        // 4 cities, find shortest tour
        const model = $.let({
            distance_matrix: [
                [0n, 10n, 15n, 20n],
                [10n, 0n, 35n, 25n],
                [15n, 35n, 0n, 30n],
                [20n, 25n, 30n, 0n],
            ],
            num_vehicles: 1n,
            depot: 0n,
            demands: variant('some', [0n, 1n, 1n, 1n]),
            vehicle_capacities: variant('some', [100n]),
            time_matrix: variant('some', [
                [0n, 10n, 15n, 20n],
                [10n, 0n, 35n, 25n],
                [15n, 35n, 0n, 30n],
                [20n, 25n, 30n, 0n],
            ]),
            time_windows: variant('some', [
                { start: 0n, end: 1000n },
                { start: 0n, end: 1000n },
                { start: 0n, end: 1000n },
                { start: 0n, end: 1000n },
            ]),
            pickup_deliveries: variant('some', [
                { pickup: 1n, delivery: 2n },
            ]),
        }, RoutingModelType);

        const config = $.let({
            first_solution: variant('some', variant('path_cheapest_arc', null)),
            metaheuristic: variant('none', null),
            max_time_seconds: variant('some', 10.0),
        }, RoutingConfigType);

        const result = $.let(GoogleOr.routingSolve(model, config));

        // Should have exactly 1 route
        $(Assert.equal(result.routes.length(), 1n));
        // Total distance should be positive
        $(Assert.greater(result.total_distance, 0n));
        $(Assert.greater(result.wall_time, East.value(0.0)));
    });

    // ========================================================================
    // Linear Programming Tests
    // ========================================================================

    Assert.examples(test, { linearSolveResourceAllocation: linearEx.linearSolveResourceAllocation, linearSolveMipRelativeGapLimit: linearEx.linearSolveMipRelativeGapLimit, linearSolveMipWarmStart: linearEx.linearSolveMipWarmStart });

    test("linear solves simple LP", $ => {
        // Maximize 3x + 2y subject to x + y <= 4, x <= 3, y <= 3, x,y >= 0
        // Optimal: x=3, y=1 -> 11
        const model = $.let({
            variables: [
                { name: "x", lower_bound: 0.0, upper_bound: 3.0, is_integer: false },
                { name: "y", lower_bound: 0.0, upper_bound: 3.0, is_integer: false },
            ],
            constraints: [
                {
                    terms: [
                        { var: "x", coeff: 1.0 },
                        { var: "y", coeff: 1.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 4.0,
                },
            ],
            objective: {
                terms: [
                    { var: "x", coeff: 3.0 },
                    { var: "y", coeff: 2.0 },
                ],
                maximize: true,
            },
        }, LinearModelType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearConfigType);

        const result = $.let(GoogleOr.linearSolve(model, config));

        $.match(result.objective_value, {
            some: ($, v) => $(Assert.equal(v, East.value(11.0))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });

        $(Assert.greater(result.wall_time, East.value(0.0)));
    });

    test("linear solves MIP with integer variables", $ => {
        // Maximize 5x + 4y, x+y <= 5, x,y integer >= 0
        // Optimal: x=5, y=0 -> 25
        const model = $.let({
            variables: [
                { name: "x", lower_bound: 0.0, upper_bound: 5.0, is_integer: true },
                { name: "y", lower_bound: 0.0, upper_bound: 5.0, is_integer: true },
            ],
            constraints: [
                {
                    terms: [
                        { var: "x", coeff: 1.0 },
                        { var: "y", coeff: 1.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 5.0,
                },
            ],
            objective: {
                terms: [
                    { var: "x", coeff: 5.0 },
                    { var: "y", coeff: 4.0 },
                ],
                maximize: true,
            },
        }, LinearModelType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearConfigType);

        const result = $.let(GoogleOr.linearSolve(model, config));

        $.match(result.objective_value, {
            some: ($, v) => $(Assert.equal(v, East.value(25.0))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });
    });

    test("linear MIP hints are advisory: a suboptimal hint never changes the optimum", $ => {
        // Same MIP as above: maximize 5x + 4y, x+y <= 5, x,y integer >= 0.
        // Optimal: x=5, y=0 -> 25. The hint suggests the feasible but
        // suboptimal (x=0, y=5) -> 20, plus a variable that does not exist.
        const model = $.let({
            variables: [
                { name: "x", lower_bound: 0.0, upper_bound: 5.0, is_integer: true },
                { name: "y", lower_bound: 0.0, upper_bound: 5.0, is_integer: true },
            ],
            constraints: [
                {
                    terms: [
                        { var: "x", coeff: 1.0 },
                        { var: "y", coeff: 1.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 5.0,
                },
            ],
            objective: {
                terms: [
                    { var: "x", coeff: 5.0 },
                    { var: "y", coeff: 4.0 },
                ],
                maximize: true,
            },
        }, LinearModelType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: some([
                { var: "x", value: 0.0 },
                { var: "y", value: 5.0 },
                { var: "dropped_out", value: 1.0 },
            ]),
        }, LinearConfigType);

        const result = $.let(GoogleOr.linearSolve(model, config));

        $.match(result.objective_value, {
            some: ($, v) => $(Assert.equal(v, East.value(25.0))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });
    });

    // ========================================================================
    // Graph Algorithm Tests
    // ========================================================================

    Assert.examples(test, { minCostFlowSupplyChain: graphEx.minCostFlowSupplyChain, maxFlowNetwork: graphEx.maxFlowNetwork, assignmentWorkerTask: graphEx.assignmentWorkerTask, minCostAssignmentUnassignedPenalty: graphEx.minCostAssignmentUnassignedPenalty, minCostAssignmentTaskCapacity: graphEx.minCostAssignmentTaskCapacity });

    test("min cost flow finds cheapest flow", $ => {
        // Simple network: 0 -> 1 -> 3, 0 -> 2 -> 3
        // Supply at 0, demand at 3
        const input = $.let({
            start_nodes: [0n, 0n, 1n, 2n],
            end_nodes:   [1n, 2n, 3n, 3n],
            capacities:  [15n, 8n, 20n, 8n],
            unit_costs:  [4n,  4n, 2n,  6n],
            supplies:    [20n, 0n, 0n, -20n],
        });

        const result = $.let(GoogleOr.minCostFlow(input));

        $(Assert.greater(result.total_cost, 0n));
        $(Assert.equal(result.flows.length(), 4n));
        $(Assert.greater(result.wall_time, East.value(0.0)));
    });

    test("max flow finds maximum throughput", $ => {
        // Diamond network: 0 -> 1, 0 -> 2, 1 -> 3, 2 -> 3
        const input = $.let({
            start_nodes: [0n, 0n, 1n, 2n],
            end_nodes:   [1n, 2n, 3n, 3n],
            capacities:  [10n, 10n, 10n, 10n],
            source: 0n,
            sink: 3n,
        });

        const result = $.let(GoogleOr.maxFlow(input));

        // Max flow through diamond: 20 (10 + 10)
        $(Assert.equal(result.total_flow, 20n));
        $(Assert.equal(result.flows.length(), 4n));
    });

    test("assignment finds optimal matching", $ => {
        // 3 workers, 3 tasks, cost matrix
        const input = $.let({
            costs: [
                [90n, 76n, 75n],
                [35n, 85n, 55n],
                [125n, 95n, 90n],
            ],
        });

        const result = $.let(GoogleOr.assignment(input));

        // Should have 3 assignments
        $(Assert.equal(result.assignments.length(), 3n));
        // Optimal: worker 0 -> task 1 (76), worker 1 -> task 0 (35), worker 2 -> task 2 (90) = 201
        $(Assert.equal(result.total_cost, 201n));
    });

    test("min cost assignment omits workers it leaves unassigned", $ => {
        // 3 workers over 2 single-slot tasks; only worker 2 can reach task 1.
        const input = $.let({
            workers: [0n, 1n, 2n],
            tasks:   [0n, 0n, 1n],
            costs:   [5n, 8n, 4n],
            unassigned_penalty: some([50n, 50n, 50n]),
            task_capacity: none,
        }, GoogleOr.Types.MinCostAssignmentInputType);

        const result = $.let(GoogleOr.minCostAssignment(input));

        // 0 -> 0 (5) and 2 -> 1 (4); worker 1 waits at 50. Only the 2 matched
        // pairs come back, but total_cost carries the penalty: 5 + 4 + 50 = 59.
        $(Assert.equal(result.assignments.length(), 2n));
        $(Assert.equal(result.total_cost, 59n));
        $(Assert.greater(result.wall_time, East.value(0.0)));
    });

    test("min cost assignment is infeasible with no opt-out and too few slots", $ => {
        // 2 workers contend for 1 slot and unassigned_penalty is none, so the
        // loser has nowhere to go and the whole problem has no solution.
        const input = $.let({
            workers: [0n, 1n],
            tasks:   [0n, 0n],
            costs:   [3n, 7n],
            unassigned_penalty: none,
            task_capacity: none,
        }, GoogleOr.Types.MinCostAssignmentInputType);

        const result = $.let(GoogleOr.minCostAssignment(input));

        $(Assert.equal(result.status, variant('infeasible', null)));
        $(Assert.equal(result.assignments.length(), 0n));
    });

    // ========================================================================
    // Shared fixtures across runners: exact where the solver is deterministic,
    // the status and objective where it is not
    // ========================================================================

    test("cpsat on one worker answers a model's one solution exactly", $ => {
        // x + y = 10 and x - y = 2 fix x = 6, y = 4; 10·b + x ≥ 16 then fixes b.
        // A feasibility problem with one solution, so every runner, and every
        // OR-Tools release, answers the same assignments.
        const model = $.let({
            int_vars: [
                { name: "x", lower_bound: 0n, upper_bound: 10n },
                { name: "y", lower_bound: 0n, upper_bound: 10n },
            ],
            bool_vars: [{ name: "b" }],
            interval_vars: [],
            constraints: [
                variant('linear', {
                    expr: { terms: [{ var: "x", coeff: 1n }, { var: "y", coeff: 1n }], constant: 0n },
                    op: variant('equal', null),
                    rhs: 10n,
                }),
                variant('linear', {
                    expr: { terms: [{ var: "x", coeff: 1n }, { var: "y", coeff: -1n }], constant: 0n },
                    op: variant('equal', null),
                    rhs: 2n,
                }),
                variant('linear', {
                    expr: { terms: [{ var: "b", coeff: 10n }, { var: "x", coeff: 1n }], constant: 0n },
                    op: variant('greater_equal', null),
                    rhs: 16n,
                }),
            ],
            objective: none,
        }, CpSatModelType);
        const config = $.let({
            max_time_seconds: some(10.0),
            num_workers: some(1n),
            log_search_progress: none,
            seed: some(1n),
            max_solutions: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatConfigType);

        const result = $.let(GoogleOr.cpsatSolve(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.assignments, new Map([["b", 1n], ["x", 6n], ["y", 4n]])));
    });

    test("cpsat on several workers answers a model's status and objective exactly", $ => {
        // maximize x + y with x + y ≤ 10: many optima, one optimum. Several
        // workers may land on any of them, so the status and the objective
        // are what every runner answers alike.
        const model = $.let({
            int_vars: [
                { name: "x", lower_bound: 0n, upper_bound: 10n },
                { name: "y", lower_bound: 0n, upper_bound: 10n },
            ],
            bool_vars: [],
            interval_vars: [],
            constraints: [
                variant('linear', {
                    expr: { terms: [{ var: "x", coeff: 1n }, { var: "y", coeff: 1n }], constant: 0n },
                    op: variant('less_equal', null),
                    rhs: 10n,
                }),
            ],
            objective: some(variant('maximize', {
                terms: [{ var: "x", coeff: 1n }, { var: "y", coeff: 1n }],
                constant: 0n,
            })),
        }, CpSatModelType);
        const config = $.let({
            max_time_seconds: some(10.0),
            num_workers: some(4n),
            log_search_progress: none,
            seed: some(3n),
            max_solutions: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatConfigType);

        const result = $.let(GoogleOr.cpsatSolve(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.objective_value, some(10.0)));
        // Whichever optimum: the assignments it answers attain it.
        $(Assert.equal(result.assignments.get("x").add(result.assignments.get("y")), 10n));
    });

    // Maximize 3x + 2y with x + y ≤ 4, x ≤ 3, y ≤ 3: one vertex, x = 3, y = 1.
    const EXACT_LP = {
        variables: [
            { name: "x", lower_bound: 0.0, upper_bound: 3.0, is_integer: false },
            { name: "y", lower_bound: 0.0, upper_bound: 3.0, is_integer: false },
        ],
        constraints: [
            {
                terms: [{ var: "x", coeff: 1.0 }, { var: "y", coeff: 1.0 }],
                lower_bound: -1e20,
                upper_bound: 4.0,
            },
        ],
        objective: {
            terms: [{ var: "x", coeff: 3.0 }, { var: "y", coeff: 2.0 }],
            maximize: true,
        },
    };

    test("linear answers an LP's status, objective and solution exactly on every backend", $ => {
        const model = $.let(EXACT_LP, LinearModelType);

        for (const backend of ['glop', 'highs', 'scip'] as const) {
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: none,
                relative_gap_limit: none,
                hints: none,
            }, LinearConfigType);
            const result = $.let(GoogleOr.linearSolve(model, config));
            $(Assert.equal(result.status, variant('optimal', null)));
            $(Assert.equal(result.objective_value, some(11.0)));
            // the vertex to an ulp: a backend's own last bit is the same on every runner, which the
            // generated LPs below hold bit for bit
            $(Assert.less(result.assignments.get("x").subtract(3.0).abs(), East.value(1e-9)));
            $(Assert.less(result.assignments.get("y").subtract(1.0).abs(), East.value(1e-9)));
        }
    });

    test("linear answers an LP's assignments as the python runner answers them, bit for bit, on every backend", $ => {
        // The vertex to the last bit of each backend's own arithmetic: python's
        // answers pinned per backend (google_or.reference.generated.ts).
        const model = $.let(EXACT_LP, LinearModelType);
        for (const backend of ['glop', 'highs', 'scip'] as const) {
            const pinned = ref.lpExact[backend];
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: none,
                relative_gap_limit: none,
                hints: none,
            }, LinearConfigType);
            const result = $.let(GoogleOr.linearSolve(model, config));
            $(Assert.equal(result.status, variant('optimal', null)));
            $(Assert.equal(result.objective_value, some(pinned.objective)));
            $(Assert.equal(result.assignments, new Map([["x", pinned.x], ["y", pinned.y]])));
        }
    });

    test("linear takes infinite bounds as ±1e20 and ±Infinity alike, on every backend", $ => {
        // Maximize x + 2y: x ≤ 4 and y ≤ 3 (rows bounded above only), x + y ≥ 1
        // (bounded below only), x and y unbounded above: x = 4, y = 3, 10 — the
        // same whether the open side is spelled ±1e20 or ±Infinity.
        for (const inf of [1e20, Infinity]) {
            const model = $.let({
                variables: [
                    { name: "x", lower_bound: 0.0, upper_bound: inf, is_integer: false },
                    { name: "y", lower_bound: 0.0, upper_bound: inf, is_integer: false },
                ],
                constraints: [
                    { terms: [{ var: "x", coeff: 1.0 }], lower_bound: -inf, upper_bound: 4.0 },
                    { terms: [{ var: "y", coeff: 1.0 }], lower_bound: -inf, upper_bound: 3.0 },
                    { terms: [{ var: "x", coeff: 1.0 }, { var: "y", coeff: 1.0 }], lower_bound: 1.0, upper_bound: inf },
                ],
                objective: { terms: [{ var: "x", coeff: 1.0 }, { var: "y", coeff: 2.0 }], maximize: true },
            }, LinearModelType);
            for (const backend of ['glop', 'highs', 'scip'] as const) {
                const config = $.let({
                    solver: some(variant(backend, null)),
                    max_time_seconds: none,
                    relative_gap_limit: none,
                    hints: none,
                }, LinearConfigType);
                const result = $.let(GoogleOr.linearSolve(model, config));
                $(Assert.equal(result.status, variant('optimal', null)));
                $(Assert.equal(result.objective_value, some(10.0)));
                $(Assert.equal(result.assignments, new Map([["x", 4.0], ["y", 3.0]])));
            }
        }
    });

    // ========================================================================
    // The columnar forms: the same solves, the model as vectors
    // ========================================================================

    Assert.examples(test, { linearSolveColumns: linearEx.linearSolveColumns, cpsatSolveColumns: cpsatEx.cpsatSolveColumns });

    test("linear columns answer the LP the named form answers, exactly, on every backend", $ => {
        // Maximize 3x + 2y with x + y ≤ 4, x, y in [0, 3]: x = 3, y = 1, 11.
        const model = $.let({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([3.0, 3.0]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([-1e20]),
            row_upper: new Float64Array([4.0]),
            row_ptr: new BigInt64Array([0n, 2n]),
            col_ix: new BigInt64Array([0n, 1n]),
            coeff: new Float64Array([1.0, 1.0]),
            objective: new Float64Array([3.0, 2.0]),
            maximize: true,
        }, LinearModelColumnsType);

        for (const backend of ['glop', 'highs'] as const) {
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: none,
                relative_gap_limit: none,
                hints: none,
            }, LinearColumnsConfigType);
            const result = $.let(GoogleOr.linearSolveColumns(model, config));
            $(Assert.equal(result.status, variant('optimal', null)));
            $(Assert.equal(result.objective_value, some(11.0)));
            $(Assert.equal(result.values.length(), 2n));
            $(Assert.less(result.values.get(0n).subtract(3.0).abs(), East.value(1e-9)));
            $(Assert.less(result.values.get(1n).subtract(1.0).abs(), East.value(1e-9)));
            $(Assert.greater(result.wall_time, East.value(0.0)));
        }
    });

    test("linear columns solve a MIP, with a hint by index", $ => {
        // The 0/1 knapsack of linearSolveMipWarmStart: values [6, 10, 12],
        // weights [2, 4, 6], capacity 10 — items 1 and 2, 22. The hint names
        // an index the model has not, which is ignored.
        const model = $.let({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([1.0, 1.0, 1.0]),
            var_integer: new Uint8ClampedArray([1, 1, 1]),
            row_lower: new Float64Array([-1e20]),
            row_upper: new Float64Array([10.0]),
            row_ptr: new BigInt64Array([0n, 3n]),
            col_ix: new BigInt64Array([0n, 1n, 2n]),
            coeff: new Float64Array([2.0, 4.0, 6.0]),
            objective: new Float64Array([6.0, 10.0, 12.0]),
            maximize: true,
        }, LinearModelColumnsType);
        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: some(0.01),
            hints: some({ index: new BigInt64Array([0n, 1n, 2n, 9n]), value: new Float64Array([0.0, 1.0, 1.0, 1.0]) }),
        }, LinearColumnsConfigType);

        const result = $.let(GoogleOr.linearSolveColumns(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.objective_value, some(22.0)));
        $(Assert.less(result.values.get(0n).abs(), East.value(1e-9)));
        $(Assert.less(result.values.get(1n).subtract(1.0).abs(), East.value(1e-9)));
        $(Assert.less(result.values.get(2n).subtract(1.0).abs(), East.value(1e-9)));
    });

    test("linear columns refuse a row pointer that does not fit the rows", $ => {
        const model = $.let({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([3.0, 3.0]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([-1e20]),
            row_upper: new Float64Array([4.0]),
            row_ptr: new BigInt64Array([0n, 1n, 2n]),
            col_ix: new BigInt64Array([0n, 1n]),
            coeff: new Float64Array([1.0, 1.0]),
            objective: new Float64Array([3.0, 2.0]),
            maximize: true,
        }, LinearModelColumnsType);
        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearColumnsConfigType);

        $(Assert.throws(GoogleOr.linearSolveColumns(model, config), /google_or_linear_solve_columns: row_ptr has 3 entries but there are 1 rows: it needs 2/));
    });

    test("cpsat columns answer the model the named form answers, exactly", $ => {
        // maximize 2x + 3y with x + y ≤ 10, x, y in [0, 10]: x = 0, y = 10, 30.
        const model = $.let({
            var_lower: new BigInt64Array([0n, 0n]),
            var_upper: new BigInt64Array([10n, 10n]),
            row_lower: new BigInt64Array([-9223372036854775808n]),
            row_upper: new BigInt64Array([10n]),
            row_ptr: new BigInt64Array([0n, 2n]),
            col_ix: new BigInt64Array([0n, 1n]),
            coeff: new BigInt64Array([1n, 1n]),
            objective: some({ coeff: new BigInt64Array([2n, 3n]), maximize: true }),
            names: none,
            interval_vars: [],
            constraints: [],
        }, CpSatModelColumnsType);
        const config = $.let({
            max_time_seconds: some(10.0),
            num_workers: some(1n),
            log_search_progress: none,
            seed: some(42n),
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: some({ index: new BigInt64Array([0n, 1n, 7n]), value: new BigInt64Array([0n, 10n, 1n]) }),
        }, CpSatColumnsConfigType);

        const result = $.let(GoogleOr.cpsatSolveColumns(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.objective_value, some(30.0)));
        $(Assert.equal(result.values, new BigInt64Array([0n, 10n])));
        $(Assert.greater(result.wall_time, East.value(0.0)));
    });

    test("cpsat columns take the other constraint kinds over named variables", $ => {
        // a, b, c in [1, 3], all different, maximize a + 2b + 3c: 1, 2, 3 — 14.
        const model = $.let({
            var_lower: new BigInt64Array([1n, 1n, 1n]),
            var_upper: new BigInt64Array([3n, 3n, 3n]),
            row_lower: new BigInt64Array([]),
            row_upper: new BigInt64Array([]),
            row_ptr: new BigInt64Array([0n]),
            col_ix: new BigInt64Array([]),
            coeff: new BigInt64Array([]),
            objective: some({ coeff: new BigInt64Array([1n, 2n, 3n]), maximize: true }),
            names: some(["a", "b", "c"]),
            interval_vars: [],
            constraints: [variant('all_different', { vars: ["a", "b", "c"] })],
        }, CpSatModelColumnsType);
        const config = $.let({
            max_time_seconds: some(10.0),
            num_workers: some(1n),
            log_search_progress: none,
            seed: some(42n),
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatColumnsConfigType);

        const result = $.let(GoogleOr.cpsatSolveColumns(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.objective_value, some(14.0)));
        $(Assert.equal(result.values, new BigInt64Array([1n, 2n, 3n])));
    });

    test("cpsat columns refuse a constraint over variables no names name", $ => {
        const model = $.let({
            var_lower: new BigInt64Array([1n, 1n]),
            var_upper: new BigInt64Array([3n, 3n]),
            row_lower: new BigInt64Array([]),
            row_upper: new BigInt64Array([]),
            row_ptr: new BigInt64Array([0n]),
            col_ix: new BigInt64Array([]),
            coeff: new BigInt64Array([]),
            objective: none,
            names: none,
            interval_vars: [],
            constraints: [variant('all_different', { vars: ["a", "b"] })],
        }, CpSatModelColumnsType);
        const config = $.let({
            max_time_seconds: none,
            num_workers: none,
            log_search_progress: none,
            seed: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatColumnsConfigType);

        $(Assert.throws(GoogleOr.cpsatSolveColumns(model, config), /google_or_cpsat_solve_columns: the interval variables and constraints name variables, but names is none/));
    });

    test("min cost flow answers a network's flows exactly", $ => {
        // 20 units from 0 to 3: 15 go 0→1→3 at 6 a unit, the other 5 0→2→3 at
        // 10 a unit, the one cheapest flow — 140 in all.
        const input = $.let({
            start_nodes: [0n, 0n, 1n, 2n],
            end_nodes:   [1n, 2n, 3n, 3n],
            capacities:  [15n, 8n, 20n, 8n],
            unit_costs:  [4n,  4n, 2n,  6n],
            supplies:    [20n, 0n, 0n, -20n],
        });

        const result = $.let(GoogleOr.minCostFlow(input));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.total_cost, 140n));
        $(Assert.equal(result.flows, [15n, 5n, 15n, 5n]));
    });


    // ========================================================================
    // Generated workloads (W1-shaped): both runners held to python's answers
    // ========================================================================

    test("linear columns answer a generated 500-variable LP identically on HiGHS", $ => {
        const model = $.let(generatedLp(500n, 7n));
        const config = $.let({
            solver: some(variant('highs', null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearColumnsConfigType);
        const result = $.let(GoogleOr.linearSolveColumns(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.objective_value, some(ref.lpSmall.objective)));
        // every assignment, bit for bit
        $(Assert.equal(result.values, ref.lpSmall.values));
        // the three times: the build before the solver, the solver's own, the whole call
        $(Assert.equal(result.build_time.greaterEqual(0.0), true));
        $(Assert.greater(result.solve_time, East.value(0.0)));
        $(Assert.equal(result.wall_time.greaterEqual(result.build_time.add(result.solve_time)), true));
    });

    // Glop's choice among the LP's tied optimal vertices is the host's own
    // floating point (CI's arm64 leg answered another vertex at the same
    // objective), so its pin is x86-64's and the harness skips it elsewhere;
    // HiGHS and SCIP answer the pinned vertex on every host.
    for (const [backend, label, pinned] of [
        ['glop', 'Glop (x86-64)', ref.lpSmallGlop],
        ['scip', 'SCIP', ref.lpSmallScip],
    ] as const) {
        test(`linear columns answer a generated 500-variable LP identically on ${label}`, $ => {
            const model = $.let(generatedLp(500n, 7n));
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: none,
                relative_gap_limit: none,
                hints: none,
            }, LinearColumnsConfigType);
            const result = $.let(GoogleOr.linearSolveColumns(model, config));

            $(Assert.equal(result.status, variant('optimal', null)));
            $(Assert.equal(result.objective_value, some(pinned.objective)));
            // every assignment, bit for bit
            $(Assert.equal(result.values, pinned.values));
        });
    }

    test("linear columns answer a generated 33,526-variable LP identically on HiGHS", $ => {
        const model = $.let(generatedLp(ref.lpLarge.variables, 7n));
        const config = $.let({
            solver: some(variant('highs', null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearColumnsConfigType);
        const result = $.let(GoogleOr.linearSolveColumns(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.values.length(), ref.lpLarge.variables));
        $(Assert.equal(result.objective_value, some(ref.lpLarge.objective)));
        // every assignment, bit for bit: two sequential weighted checksums and a sample
        $(Assert.equal(weightedSum(result.values, 7n), ref.lpLarge.checksum7));
        $(Assert.equal(weightedSum(result.values, 101n), ref.lpLarge.checksum101));
        for (const [i, v] of ref.lpLarge.sample) {
            $(Assert.equal(result.values.get(i), v));
        }
    });

    for (const [n, pinned] of [[50n, ref.assignment50], [300n, ref.assignment300], [600n, ref.assignment600]] as const) {
        test(`cpsat on one worker answers a generated assignment of ${n} decisions identically`, $ => {
            const model = $.let(generatedAssignment(n, 3n));
            const config = $.let({
                max_time_seconds: some(60.0),
                num_workers: some(1n),
                log_search_progress: none,
                seed: some(1n),
                max_solutions: none,
                relative_gap_limit: none,
                absolute_gap_limit: none,
                hints: none,
            }, CpSatConfigType);
            const result = $.let(GoogleOr.cpsatSolve(model, config));

            $(Assert.equal(result.status, variant('optimal', null)));
            $(Assert.equal(result.objective_value, some(pinned.objective)));
            $(Assert.equal(result.best_bound, some(pinned.objective)));
            $(Assert.equal(result.assignments, pinned.assignments));
            $(Assert.equal(result.build_time.greaterEqual(0.0), true));
            $(Assert.greater(result.solve_time, East.value(0.0)));
            $(Assert.equal(result.wall_time.greaterEqual(result.build_time.add(result.solve_time)), true));
        });
    }

    test("cpsat on several workers answers a generated model's optimum, satisfying its constraints", $ => {
        // Whichever optimum eight workers land on: optimal, the pinned objective,
        // the bound at it, and an assignment the model's constraints hold at.
        const model = $.let(generatedAssignment(300n, 3n));
        const config = $.let({
            max_time_seconds: some(60.0),
            num_workers: some(8n),
            log_search_progress: none,
            seed: some(5n),
            max_solutions: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatConfigType);
        const result = $.let(GoogleOr.cpsatSolve(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.objective_value, some(ref.assignment300.objective)));
        $(Assert.equal(result.best_bound, some(ref.assignment300.objective)));
        const evaluated = $.let(evaluateModel(model, result.assignments));
        $(Assert.equal(evaluated.satisfied, true));
        $(Assert.equal(evaluated.objective, result.objective_value.unwrap()));
    });

    for (const [gapName, gapConfig, within] of [
        ['relative', { relative_gap_limit: some(0.1), absolute_gap_limit: none }, (objective: FloatExpr, bound: FloatExpr) => objective.subtract(bound).lessEqual(objective.abs().multiply(0.1).add(1e-9))],
        ['absolute', { relative_gap_limit: none, absolute_gap_limit: some(100000.0) }, (objective: FloatExpr, bound: FloatExpr) => objective.subtract(bound).lessEqual(East.value(100000.0 + 1e-9))],
    ] as const) {
        test(`cpsat under a time limit answers within the configured ${gapName} gap`, $ => {
            // Optimal or feasible, the model's constraints hold at the answer, its
            // objective is the recomputed one, within the gap of the solver's own
            // bound, and within the gap of the optimum python found.
            const model = $.let(generatedAssignment(600n, 3n));
            const config = $.let({
                max_time_seconds: some(2.0),
                num_workers: some(8n),
                log_search_progress: none,
                seed: some(5n),
                max_solutions: none,
                hints: none,
                ...gapConfig,
            }, CpSatConfigType);
            const result = $.let(GoogleOr.cpsatSolve(model, config));

            $(Assert.equal(result.status.hasTag('optimal').or(() => result.status.hasTag('feasible')), true));
            const evaluated = $.let(evaluateModel(model, result.assignments));
            $(Assert.equal(evaluated.satisfied, true));
            const objective = $.let(result.objective_value.unwrap());
            const bound = $.let(result.best_bound.unwrap());
            $(Assert.equal(evaluated.objective, objective));
            $(Assert.equal(within(objective, bound), true));
            $(Assert.equal(objective.greaterEqual(ref.assignment600.objective - 1e-9), true));
            $(Assert.equal(within(objective, East.value(ref.assignment600.objective)), true));
        });
    }

    test("cpsat refuses a seed outside the solver's 32-bit range, on every form", $ => {
        const model = $.let({
            int_vars: [{ name: "x", lower_bound: 0n, upper_bound: 10n }],
            bool_vars: [],
            interval_vars: [],
            constraints: [],
            objective: none,
        }, CpSatModelType);
        const config = $.let({
            max_time_seconds: none,
            num_workers: none,
            log_search_progress: none,
            seed: some(4294967296n),
            max_solutions: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatConfigType);
        $(Assert.throws(GoogleOr.cpsatSolve(model, config), /google_or_cpsat_solve: seed 4294967296 is outside the solver's 32-bit range \(-2147483648 \.\. 2147483647\)/));
        $(Assert.throws(GoogleOr.cpsatSolveAll(model, config), /google_or_cpsat_solve_all: seed 4294967296 is outside the solver's 32-bit range/));

        const columns = $.let({
            var_lower: new BigInt64Array([0n]),
            var_upper: new BigInt64Array([10n]),
            row_lower: new BigInt64Array([]),
            row_upper: new BigInt64Array([]),
            row_ptr: new BigInt64Array([0n]),
            col_ix: new BigInt64Array([]),
            coeff: new BigInt64Array([]),
            objective: none,
            names: none,
            interval_vars: [],
            constraints: [],
        }, CpSatModelColumnsType);
        const columnsConfig = $.let({
            max_time_seconds: none,
            num_workers: none,
            log_search_progress: none,
            seed: some(-2147483649n),
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatColumnsConfigType);
        $(Assert.throws(GoogleOr.cpsatSolveColumns(columns, columnsConfig), /google_or_cpsat_solve_columns: seed -2147483649 is outside the solver's 32-bit range/));
    });

    // ── CP-SAT: an unsolved response, an observed lone solution, a 0/1 integer as a literal ──

    const cpSatPlain = {
        max_time_seconds: none, num_workers: some(1n), log_search_progress: none, seed: some(1n),
        max_solutions: none, relative_gap_limit: none, absolute_gap_limit: none, hints: none,
    };

    test("an infeasible model of 2,000 booleans answers infeasible with no assignments on every runner", $ => {
        // a response with no solution has an empty value array: nothing may be read from it
        const boolVars = $.let(East.value([], ArrayType(CpSatBoolVarType)));
        const terms = $.let(East.value([], ArrayType(CpSatLinearTermType)));
        $.for(East.Array.range(0n, 2000n), ($, i) => {
            const name = $.let(East.value("b").concat(East.print(i)));
            $(boolVars.pushLast({ name }));
            $(terms.pushLast({ var: name, coeff: 1n }));
        });
        const model = $.let({
            int_vars: East.value([], ArrayType(CpSatIntVarType)),
            bool_vars: boolVars,
            interval_vars: East.value([], ArrayType(CpSatIntervalVarType)),
            constraints: [variant('linear', { expr: { terms, constant: 0n }, op: variant('greater_equal', null), rhs: 2001n })],
            objective: none,
        }, CpSatModelType);
        const config = $.let(cpSatPlain, CpSatConfigType);
        const result = $.let(GoogleOr.cpsatSolve(model, config));
        $(Assert.equal(result.status, variant('infeasible', null)));
        $(Assert.equal(result.assignments.keys(), new Set<string>()));
        $(Assert.equal(result.objective_value, none));
        $(Assert.equal(GoogleOr.cpsatSolveAll(model, config).length(), 0n));
    });

    test("solve_all labels every solution it observed feasible on every runner, a lone one included", $ => {
        const model = $.let({
            int_vars: [],
            bool_vars: [{ name: "x" }],
            interval_vars: [],
            constraints: [variant('linear', { expr: { terms: [{ var: "x", coeff: 1n }], constant: 0n }, op: variant('equal', null), rhs: 1n })],
            objective: none,
        }, CpSatModelType);
        const all = $.let(GoogleOr.cpsatSolveAll(model, $.let(cpSatPlain, CpSatConfigType)));
        $(Assert.equal(all.length(), 1n));
        $(Assert.equal(all.get(0n).status, variant('feasible', null)));
        $(Assert.equal(all.get(0n).assignments.get("x"), 1n));
    });

    test("an integer variable of domain [0, 1] serves as a literal on every runner", $ => {
        const model = $.let({
            int_vars: [{ name: "y", lower_bound: 0n, upper_bound: 1n }],
            bool_vars: [{ name: "x" }],
            interval_vars: [],
            constraints: [
                // ¬y ∨ x, and x → y, with y = 1: so x = 1
                variant('bool_or', { literals: [{ var: "y", negated: true }, { var: "x", negated: false }] }),
                variant('implication', { if_literal: { var: "x", negated: false }, then_literal: { var: "y", negated: false } }),
                variant('linear', { expr: { terms: [{ var: "y", coeff: 1n }], constant: 0n }, op: variant('equal', null), rhs: 1n }),
            ],
            objective: none,
        }, CpSatModelType);
        const result = $.let(GoogleOr.cpsatSolve(model, $.let(cpSatPlain, CpSatConfigType)));
        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.equal(result.assignments.get("x"), 1n));
        $(Assert.equal(result.assignments.get("y"), 1n));
    });

    // ========================================================================
    // MathOpt Dual-Capable LP / MIP Tests
    // ========================================================================

    Assert.examples(test, {
        linearSolveWithDuals: linearEx.linearSolveWithDuals,
        linearSolveColumnsWithDuals: linearEx.linearSolveColumnsWithDuals,
    });

    test("linearSolveWithDuals returns exact lower/upper/slack duals and satisfies strong duality on HiGHS and GLOP", $ => {
        // Minimize 2x + 5y subject to:
        //   row 0 (binding lower): x + y >= 6   -> dual = +5
        //   row 1 (binding upper): x     <= 4   -> dual = -3 (upper-bound shadow price = +3)
        //   row 2 (slack upper):   y     <= 10  -> dual =  0
        //   x >= 0, y >= 0
        // Unique optimum: x = 4, y = 2, objective = 18. Strong duality: 6*5 + 4*(-3) + 10*0 = 18.
        const model = $.let({
            variables: [
                { name: "x", lower_bound: 0.0, upper_bound: Infinity, is_integer: false },
                { name: "y", lower_bound: 0.0, upper_bound: Infinity, is_integer: false },
            ],
            constraints: [
                { terms: [{ var: "x", coeff: 1.0 }, { var: "y", coeff: 1.0 }], lower_bound: 6.0, upper_bound: Infinity },
                { terms: [{ var: "x", coeff: 1.0 }], lower_bound: -Infinity, upper_bound: 4.0 },
                { terms: [{ var: "y", coeff: 1.0 }], lower_bound: -Infinity, upper_bound: 10.0 },
            ],
            objective: {
                terms: [{ var: "x", coeff: 2.0 }, { var: "y", coeff: 5.0 }],
                maximize: false,
            },
        }, LinearModelType);

        for (const backend of ['highs', 'glop'] as const) {
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: some(10.0),
                relative_gap_limit: none,
                hints: none,
            }, LinearConfigType);
            const result = $.let(GoogleOr.linearSolveWithDuals(model, config));

            $(Assert.equal(result.status, variant('optimal', null)));
            $(Assert.equal(result.used_fallback, false));
            $(Assert.equal(result.row_duals.length(), 3n));
            $.match(result.objective_value, {
                some: ($, obj) => $(Assert.less(obj.subtract(18.0).abs(), East.value(1e-6))),
                none: $ => $(Assert.fail(East.value("Expected objective value"))),
            });
            $(Assert.less(result.assignments.get("x").subtract(4.0).abs(), East.value(1e-6)));
            $(Assert.less(result.assignments.get("y").subtract(2.0).abs(), East.value(1e-6)));
            $(Assert.less(result.row_duals.get(0n).subtract(5.0).abs(), East.value(1e-6)));
            $(Assert.less(result.row_duals.get(1n).add(3.0).abs(), East.value(1e-6)));
            $(Assert.less(result.row_duals.get(2n).abs(), East.value(1e-6)));
            // Strong duality: 6 * y_0 + 4 * y_1 + 10 * y_2 == 18
            const dualObj = $.let(
                result.row_duals.get(0n).multiply(6.0)
                    .add(result.row_duals.get(1n).multiply(4.0))
                    .add(result.row_duals.get(2n).multiply(10.0))
            );
            $(Assert.less(dualObj.subtract(18.0).abs(), East.value(1e-6)));
            $(Assert.equal(result.build_time.greaterEqual(0.0), true));
            $(Assert.equal(result.solve_time.greaterEqual(0.0), true));
            $(Assert.equal(result.wall_time.greaterEqual(result.build_time.add(result.solve_time)), true));
        }
    });

    test("linearSolveWithDuals follows MathOpt sign convention on maximization LPs", $ => {
        // Maximize 3x + 2y with x + y <= 4, 0 <= x, y <= 3 -> x = 3, y = 1, obj = 11, dual = +2.
        const model = $.let(EXACT_LP, LinearModelType);
        for (const backend of ['highs', 'glop'] as const) {
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: none,
                relative_gap_limit: none,
                hints: none,
            }, LinearConfigType);
            const result = $.let(GoogleOr.linearSolveWithDuals(model, config));

            $(Assert.equal(result.status, variant('optimal', null)));
            $.match(result.objective_value, {
                some: ($, obj) => $(Assert.less(obj.subtract(11.0).abs(), East.value(1e-6))),
                none: $ => $(Assert.fail(East.value("Expected objective value"))),
            });
            $(Assert.equal(result.row_duals.length(), 1n));
            $(Assert.less(result.row_duals.get(0n).subtract(2.0).abs(), East.value(1e-6)));
        }
    });

    test("linearSolveWithDuals sums duplicate variable terms in constraints and objective", $ => {
        // Minimize (-0.4x) + (-0.6x) = -x subject to x + x <= 4, 0 <= x <= 10 -> x = 2, obj = -2, dual = -0.5.
        const model = $.let({
            variables: [{ name: "x", lower_bound: 0.0, upper_bound: 10.0, is_integer: false }],
            constraints: [
                {
                    terms: [
                        { var: "x", coeff: 1.0 },
                        { var: "x", coeff: 1.0 },
                        { var: "x", coeff: 0.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 4.0,
                },
            ],
            objective: {
                terms: [
                    { var: "x", coeff: -0.4 },
                    { var: "x", coeff: -0.6 },
                ],
                maximize: false,
            },
        }, LinearModelType);
        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearConfigType);
        const result = $.let(GoogleOr.linearSolveWithDuals(model, config));

        $(Assert.equal(result.status, variant('optimal', null)));
        $(Assert.less(result.assignments.get("x").subtract(2.0).abs(), East.value(1e-6)));
        $.match(result.objective_value, {
            some: ($, obj) => $(Assert.less(obj.add(2.0).abs(), East.value(1e-6))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });
        $(Assert.less(result.row_duals.get(0n).add(0.5).abs(), East.value(1e-6)));
    });

    test("linearSolveWithDuals solves warm-started MIPs with hints and zero-fills row_duals", $ => {
        const model = $.let({
            variables: [
                { name: "x0", lower_bound: 0.0, upper_bound: 1.0, is_integer: true },
                { name: "x1", lower_bound: 0.0, upper_bound: 1.0, is_integer: true },
                { name: "x2", lower_bound: 0.0, upper_bound: 1.0, is_integer: true },
            ],
            constraints: [
                {
                    terms: [
                        { var: "x0", coeff: 2.0 },
                        { var: "x1", coeff: 4.0 },
                        { var: "x2", coeff: 6.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 10.0,
                },
            ],
            objective: {
                terms: [
                    { var: "x0", coeff: 6.0 },
                    { var: "x1", coeff: 10.0 },
                    { var: "x2", coeff: 12.0 },
                ],
                maximize: true,
            },
        }, LinearModelType);

        for (const backend of ['highs', 'scip'] as const) {
            const config = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: some(10.0),
                relative_gap_limit: some(0.001),
                hints: some([
                    { var: "x0", value: 0.0 },
                    { var: "x1", value: 1.0 },
                    { var: "x2", value: 1.0 },
                    { var: "dropped_out", value: 1.0 },
                ]),
            }, LinearConfigType);
            const result = $.let(GoogleOr.linearSolveWithDuals(model, config));

            $(Assert.equal(result.status, variant('optimal', null)));
            $.match(result.objective_value, {
                some: ($, obj) => $(Assert.less(obj.subtract(22.0).abs(), East.value(1e-6))),
                none: $ => $(Assert.fail(East.value("Expected objective value"))),
            });
            $(Assert.equal(result.row_duals.length(), 1n));
            $(Assert.equal(result.row_duals.get(0n), 0.0));
            $(Assert.equal(result.reduced_costs.size(), 0n));
        }
    });

    test("linearSolveWithDuals handles empty and infeasible models cleanly and rejects unknown variables", $ => {
        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, LinearConfigType);

        const emptyFeasible = $.let({
            variables: [],
            constraints: [{ terms: [], lower_bound: -1.0, upper_bound: 1.0 }],
            objective: { terms: [], maximize: false },
        }, LinearModelType);
        const r1 = $.let(GoogleOr.linearSolveWithDuals(emptyFeasible, config));
        $(Assert.equal(r1.status, variant('optimal', null)));
        $(Assert.equal(r1.objective_value, some(0.0)));
        $(Assert.equal(r1.row_duals, [0.0]));

        const emptyInfeasible = $.let({
            variables: [],
            constraints: [{ terms: [], lower_bound: 1.0, upper_bound: 2.0 }],
            objective: { terms: [], maximize: false },
        }, LinearModelType);
        const r2 = $.let(GoogleOr.linearSolveWithDuals(emptyInfeasible, config));
        $(Assert.equal(r2.status, variant('infeasible', null)));
        $(Assert.equal(r2.objective_value, none));
        $(Assert.equal(r2.row_duals, [0.0]));

        const badVar = $.let({
            variables: [{ name: "x", lower_bound: 0.0, upper_bound: 1.0, is_integer: false }],
            constraints: [{ terms: [{ var: "missing", coeff: 1.0 }], lower_bound: 0.0, upper_bound: 1.0 }],
            objective: { terms: [{ var: "x", coeff: 1.0 }], maximize: false },
        }, LinearModelType);
        $(Assert.throws(GoogleOr.linearSolveWithDuals(badVar, config), /google_or_linear_solve_with_duals: unknown variable 'missing'/));
    });

    test("linearSolveColumnsWithDuals matches the named form on LPs, duplicate col_ix, and hinted MIPs", $ => {
        // Minimize 2x + 5y s.t. x + y >= 6 (with duplicate col_ix 0 split 0.4 + 0.6), x <= 4, y <= 10
        const lpModel = $.let({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([Infinity, Infinity]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([6.0, -Infinity, -Infinity]),
            row_upper: new Float64Array([Infinity, 4.0, 10.0]),
            row_ptr: new BigInt64Array([0n, 3n, 4n, 5n]),
            col_ix: new BigInt64Array([0n, 0n, 1n, 0n, 1n]),
            coeff: new Float64Array([0.4, 0.6, 1.0, 1.0, 1.0]),
            objective: new Float64Array([2.0, 5.0]),
            maximize: false,
        }, LinearModelColumnsType);

        for (const backend of ['highs', 'glop'] as const) {
            const cfg = $.let({
                solver: some(variant(backend, null)),
                max_time_seconds: some(10.0),
                relative_gap_limit: none,
                hints: none,
            }, LinearColumnsConfigType);
            const res = $.let(GoogleOr.linearSolveColumnsWithDuals(lpModel, cfg));
            $(Assert.equal(res.status, variant('optimal', null)));
            $(Assert.equal(res.used_fallback, false));
            $(Assert.equal(res.values.length(), 2n));
            $(Assert.equal(res.row_duals.length(), 3n));
            $(Assert.equal(res.reduced_costs.length(), 2n));
            $.match(res.objective_value, {
                some: ($, obj) => $(Assert.less(obj.subtract(18.0).abs(), East.value(1e-6))),
                none: $ => $(Assert.fail(East.value("Expected objective value"))),
            });
            $(Assert.less(res.values.get(0n).subtract(4.0).abs(), East.value(1e-6)));
            $(Assert.less(res.values.get(1n).subtract(2.0).abs(), East.value(1e-6)));
            $(Assert.less(res.row_duals.get(0n).subtract(5.0).abs(), East.value(1e-6)));
            $(Assert.less(res.row_duals.get(1n).add(3.0).abs(), East.value(1e-6)));
            $(Assert.less(res.row_duals.get(2n).abs(), East.value(1e-6)));
            // Both x=4 and y=2 are strictly inside their variable bounds [0, +inf), so reduced costs are 0
            $(Assert.less(res.reduced_costs.get(0n).abs(), East.value(1e-6)));
            $(Assert.less(res.reduced_costs.get(1n).abs(), East.value(1e-6)));
        }

        // Hinted MIP in columns: 0/1 knapsack -> obj 22, zero-filled row_duals
        const mipModel = $.let({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([1.0, 1.0, 1.0]),
            var_integer: new Uint8ClampedArray([1, 1, 1]),
            row_lower: new Float64Array([-1e20]),
            row_upper: new Float64Array([10.0]),
            row_ptr: new BigInt64Array([0n, 3n]),
            col_ix: new BigInt64Array([0n, 1n, 2n]),
            coeff: new Float64Array([2.0, 4.0, 6.0]),
            objective: new Float64Array([6.0, 10.0, 12.0]),
            maximize: true,
        }, LinearModelColumnsType);
        const mipCfg = $.let({
            solver: none,
            max_time_seconds: some(10.0),
            relative_gap_limit: some(0.01),
            hints: some({ index: new BigInt64Array([0n, 1n, 2n, 99n]), value: new Float64Array([0.0, 1.0, 1.0, 1.0]) }),
        }, LinearColumnsConfigType);
        const mipRes = $.let(GoogleOr.linearSolveColumnsWithDuals(mipModel, mipCfg));
        $(Assert.equal(mipRes.status, variant('optimal', null)));
        $.match(mipRes.objective_value, {
            some: ($, obj) => $(Assert.less(obj.subtract(22.0).abs(), East.value(1e-6))),
            none: $ => $(Assert.fail(East.value("Expected objective value"))),
        });
        $(Assert.equal(mipRes.row_duals.length(), 1n));
        $(Assert.equal(mipRes.row_duals.get(0n), 0.0));
        $(Assert.equal(mipRes.reduced_costs.length(), 3n));
        $(Assert.equal(mipRes.reduced_costs.get(0n), 0.0));
        $(Assert.equal(mipRes.reduced_costs.get(1n), 0.0));
        $(Assert.equal(mipRes.reduced_costs.get(2n), 0.0));
    });

    test("hardened: CP-SAT bool_and, exactly_k, element, cumulative, circuit, not_equal, optional interval, and linear constant", $ => {
        // 1. bool_and, exactly_k, element, not_equal, linear constant=5
        // x in [0, 3], x != 2; values = [10, 40, 99, 25]; target = values[x];
        // b0 & b1 via bool_and => b0=1, b1=1; exactly_k([b0, b1, b2], 2) => b2=0;
        // linear: x + 5 >= 6 => x >= 1; maximize target => x=1, target=40!
        const m1 = $.let({
            int_vars: [
                { name: "x", lower_bound: 0n, upper_bound: 3n },
                { name: "target", lower_bound: 0n, upper_bound: 100n },
            ],
            bool_vars: [{ name: "b0" }, { name: "b1" }, { name: "b2" }],
            interval_vars: [],
            constraints: [
                variant("bool_and", { literals: [{ var: "b0", negated: false }, { var: "b1", negated: false }] }),
                variant("exactly_k", { vars: ["b0", "b1", "b2"], k: 2n }),
                variant("linear", { expr: { terms: [{ var: "x", coeff: 1n }], constant: 0n }, op: variant("not_equal", null), rhs: 2n }),
                variant("linear", { expr: { terms: [{ var: "x", coeff: 1n }], constant: 5n }, op: variant("greater_equal", null), rhs: 6n }),
                variant("element", { index_var: "x", values: [10n, 40n, 99n, 25n], target_var: "target" }),
            ],
            objective: some(variant("maximize", { terms: [{ var: "target", coeff: 1n }], constant: 0n })),
        }, CpSatModelType);
        const cfg = $.let({
            max_time_seconds: some(10.0),
            num_workers: some(1n),
            log_search_progress: none,
            seed: some(1n),
            max_solutions: none,
            relative_gap_limit: none,
            absolute_gap_limit: none,
            hints: none,
        }, CpSatConfigType);
        const r1 = $.let(GoogleOr.cpsatSolve(m1, cfg));
        $(Assert.equal(r1.status, variant("optimal", null)));
        $(Assert.equal(r1.assignments.get("x"), 1n));
        $(Assert.equal(r1.assignments.get("target"), 40n));
        $(Assert.equal(r1.assignments.get("b0"), 1n));
        $(Assert.equal(r1.assignments.get("b1"), 1n));
        $(Assert.equal(r1.assignments.get("b2"), 0n));

        // 2. cumulative + optional interval (is_present):
        // Two mandatory tasks (dur=3, demand=2) + one optional task (dur=3, demand=2, is_present="p");
        // capacity=3 => no two can overlap; if p=1 makespan >= 9, if p=0 makespan = 6.
        // Force p=1 via bool_and => optimal makespan == 9!
        const mCum = $.let({
            int_vars: [
                { name: "s0", lower_bound: 0n, upper_bound: 15n },
                { name: "d0", lower_bound: 3n, upper_bound: 3n },
                { name: "e0", lower_bound: 0n, upper_bound: 15n },
                { name: "s1", lower_bound: 0n, upper_bound: 15n },
                { name: "d1", lower_bound: 3n, upper_bound: 3n },
                { name: "e1", lower_bound: 0n, upper_bound: 15n },
                { name: "s2", lower_bound: 0n, upper_bound: 15n },
                { name: "d2", lower_bound: 3n, upper_bound: 3n },
                { name: "e2", lower_bound: 0n, upper_bound: 15n },
                { name: "mk", lower_bound: 0n, upper_bound: 15n },
            ],
            bool_vars: [{ name: "p" }],
            interval_vars: [
                { name: "iv0", start: "s0", size: "d0", end: "e0", is_present: none },
                { name: "iv1", start: "s1", size: "d1", end: "e1", is_present: none },
                { name: "iv2", start: "s2", size: "d2", end: "e2", is_present: some("p") },
            ],
            constraints: [
                variant("bool_and", { literals: [{ var: "p", negated: false }] }),
                variant("cumulative", { intervals: ["iv0", "iv1", "iv2"], demands: [2n, 2n, 2n], capacity: 3n }),
                variant("linear", { expr: { terms: [{ var: "mk", coeff: 1n }, { var: "e0", coeff: -1n }], constant: 0n }, op: variant("greater_equal", null), rhs: 0n }),
                variant("linear", { expr: { terms: [{ var: "mk", coeff: 1n }, { var: "e1", coeff: -1n }], constant: 0n }, op: variant("greater_equal", null), rhs: 0n }),
                variant("linear", { expr: { terms: [{ var: "mk", coeff: 1n }, { var: "e2", coeff: -1n }], constant: 0n }, op: variant("greater_equal", null), rhs: 0n }),
            ],
            objective: some(variant("minimize", { terms: [{ var: "mk", coeff: 1n }], constant: 0n })),
        }, CpSatModelType);
        const rCum = $.let(GoogleOr.cpsatSolve(mCum, cfg));
        $(Assert.equal(rCum.status, variant("optimal", null)));
        $(Assert.equal(rCum.assignments.get("mk"), 9n));

        // 3. circuit on 3 nodes (0, 1, 2): only two Hamiltonian cycles 0->1->2->0 (cost 1+2+3=6) vs 0->2->1->0 (cost 5+5+5=15)
        const mCirc = $.let({
            int_vars: [],
            bool_vars: [
                { name: "a01" }, { name: "a12" }, { name: "a20" },
                { name: "a02" }, { name: "a21" }, { name: "a10" },
            ],
            interval_vars: [],
            constraints: [
                variant("circuit", {
                    arcs: [
                        { tail: 0n, head: 1n, literal: "a01" },
                        { tail: 1n, head: 2n, literal: "a12" },
                        { tail: 2n, head: 0n, literal: "a20" },
                        { tail: 0n, head: 2n, literal: "a02" },
                        { tail: 2n, head: 1n, literal: "a21" },
                        { tail: 1n, head: 0n, literal: "a10" },
                    ],
                }),
            ],
            objective: some(variant("minimize", {
                terms: [
                    { var: "a01", coeff: 1n }, { var: "a12", coeff: 2n }, { var: "a20", coeff: 3n },
                    { var: "a02", coeff: 5n }, { var: "a21", coeff: 5n }, { var: "a10", coeff: 5n },
                ],
                constant: 0n,
            })),
        }, CpSatModelType);
        const rCirc = $.let(GoogleOr.cpsatSolve(mCirc, cfg));
        $(Assert.equal(rCirc.status, variant("optimal", null)));
        $(Assert.equal(rCirc.assignments.get("a01"), 1n));
        $(Assert.equal(rCirc.assignments.get("a12"), 1n));
        $(Assert.equal(rCirc.assignments.get("a20"), 1n));
        $(Assert.equal(rCirc.assignments.get("a02"), 0n));
    });

    test("hardened: routing exact TSP tour, all metaheuristics & first_solution strategies, infeasible & invalid-input errors", $ => {
        // 4-node asymmetric TSP with unique optimal cycle 0->1->2->3->0 of length 2+3+4+5 = 14
        const dist = [
            [0n, 2n, 20n, 20n],
            [20n, 0n, 3n, 20n],
            [20n, 20n, 0n, 4n],
            [5n, 20n, 20n, 0n],
        ];
        const tsp = $.let({
            distance_matrix: dist,
            num_vehicles: 1n,
            depot: 0n,
            demands: none,
            vehicle_capacities: none,
            time_matrix: none,
            time_windows: none,
            pickup_deliveries: none,
        }, RoutingModelType);

        for (const mh of ["greedy_descent", "guided_local_search", "simulated_annealing", "tabu_search"] as const) {
            const res = $.let(GoogleOr.routingSolve(tsp, {
                first_solution: some(variant("path_cheapest_arc", null)),
                metaheuristic: some(variant(mh, null)),
                max_time_seconds: some(1.0),
            }));
            $(Assert.equal(res.total_distance, 14n));
            const route = $.let(res.routes.get(0n));
            $(Assert.equal(route.distance, 14n));
            $(Assert.equal(route.nodes, [0n, 1n, 2n, 3n, 0n]));
        }

        // First solution strategies on symmetric 4-node matrix (optimal cycle 0-1-2-3-0 = 4)
        const symDist = [
            [0n, 1n, 10n, 1n],
            [1n, 0n, 1n, 10n],
            [10n, 1n, 0n, 1n],
            [1n, 10n, 1n, 0n],
        ];
        const symTsp = $.let({
            distance_matrix: symDist,
            num_vehicles: 1n,
            depot: 0n,
            demands: none,
            vehicle_capacities: none,
            time_matrix: none,
            time_windows: none,
            pickup_deliveries: none,
        }, RoutingModelType);
        for (const fs of ["savings", "christofides", "parallel_cheapest_insertion", "local_cheapest_insertion", "first_unbound_min_value"] as const) {
            const res = $.let(GoogleOr.routingSolve(symTsp, {
                first_solution: some(variant(fs, null)),
                metaheuristic: none,
                max_time_seconds: some(1.0),
            }));
            $(Assert.greater(res.total_distance, 0n));
            $(Assert.equal(res.routes.get(0n).nodes.get(0n), 0n));
            $(Assert.equal(res.routes.get(0n).nodes.get(4n), 0n));
        }

        // Infeasible CVRP (total demand 100 > vehicle capacity 5)
        const infCvrp = $.let({
            distance_matrix: symDist,
            num_vehicles: 1n,
            depot: 0n,
            demands: some([0n, 50n, 50n, 50n]),
            vehicle_capacities: some([5n]),
            time_matrix: none,
            time_windows: none,
            pickup_deliveries: none,
        }, RoutingModelType);
        const rInf = $.let(GoogleOr.routingSolve(infCvrp, {
            first_solution: none,
            metaheuristic: none,
            max_time_seconds: some(1.0),
        }));
        $(Assert.equal(rInf.routes.length(), 0n));

        // Invalid routing inputs rejected on both runners (never abort)
        const badDepot = $.let({ ...tsp, depot: 9n }, RoutingModelType);
        $(Assert.throws(GoogleOr.routingSolve(badDepot, {
            first_solution: none, metaheuristic: none, max_time_seconds: none,
        }), /depot|range|bounds/i));
    });

    test("hardened: linearSolveColumns duplicate col_ix summing, non-zero reduced costs, infeasible/empty LPs, and graph parity/errors", $ => {
        // 1. linearSolveColumns duplicate col_ix MUST sum (0.4 + 0.6 = 1.0), NOT overwrite to 0.6!
        // Minimize -x s.t. (0.4 + 0.6)*x <= 2 => x* = 2, obj = -2 (overwrite bug gave x* = 3.333!)
        const dupLp = $.let({
            var_lower: new Float64Array([0.0]),
            var_upper: new Float64Array([10.0]),
            var_integer: new Uint8ClampedArray([0]),
            row_lower: new Float64Array([-1e20]),
            row_upper: new Float64Array([2.0]),
            row_ptr: new BigInt64Array([0n, 2n]),
            col_ix: new BigInt64Array([0n, 0n]),
            coeff: new Float64Array([0.4, 0.6]),
            objective: new Float64Array([-1.0]),
            maximize: false,
        }, LinearModelColumnsType);
        const dupRes = $.let(GoogleOr.linearSolveColumns(dupLp, {
            solver: some(variant("glop", null)),
            max_time_seconds: some(5.0),
            relative_gap_limit: none,
            hints: none,
        }));
        $(Assert.equal(dupRes.status, variant("optimal", null)));
        $(Assert.less(dupRes.values.get(0n).subtract(2.0).abs(), East.value(1e-6)));

        // 2. Non-zero reduced costs in linearSolveColumnsWithDuals:
        // Minimize 2*x + 10*z s.t. x + z >= 4, x >= 0, z >= 0
        // Optimal: x=4, z=0, obj=8, row_dual=+2, reduced_cost(x)=0, reduced_cost(z)=10 - 2 = +8!
        const rcLp = $.let({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([Infinity, Infinity]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([4.0]),
            row_upper: new Float64Array([Infinity]),
            row_ptr: new BigInt64Array([0n, 2n]),
            col_ix: new BigInt64Array([0n, 1n]),
            coeff: new Float64Array([1.0, 1.0]),
            objective: new Float64Array([2.0, 10.0]),
            maximize: false,
        }, LinearModelColumnsType);
        const rcRes = $.let(GoogleOr.linearSolveColumnsWithDuals(rcLp, {
            solver: some(variant("highs", null)),
            max_time_seconds: some(5.0),
            relative_gap_limit: none,
            hints: none,
        }));
        $(Assert.equal(rcRes.status, variant("optimal", null)));
        $(Assert.less(rcRes.values.get(0n).subtract(4.0).abs(), East.value(1e-6)));
        $(Assert.less(rcRes.values.get(1n).abs(), East.value(1e-6)));
        $(Assert.less(rcRes.row_duals.get(0n).subtract(2.0).abs(), East.value(1e-6)));
        $(Assert.less(rcRes.reduced_costs.get(0n).abs(), East.value(1e-6)));
        $(Assert.less(rcRes.reduced_costs.get(1n).subtract(8.0).abs(), East.value(1e-6)));

        // Empty linearSolveColumnsWithDuals
        const emptyCols = $.let({
            var_lower: new Float64Array([]),
            var_upper: new Float64Array([]),
            var_integer: new Uint8ClampedArray([]),
            row_lower: new Float64Array([-1.0]),
            row_upper: new Float64Array([1.0]),
            row_ptr: new BigInt64Array([0n, 0n]),
            col_ix: new BigInt64Array([]),
            coeff: new Float64Array([]),
            objective: new Float64Array([]),
            maximize: false,
        }, LinearModelColumnsType);
        const empRes = $.let(GoogleOr.linearSolveColumnsWithDuals(emptyCols, {
            solver: none, max_time_seconds: none, relative_gap_limit: none, hints: none,
        }));
        $(Assert.equal(empRes.status, variant("optimal", null)));
        $(Assert.equal(empRes.objective_value, some(0.0)));

        // 3. Graph: infeasible minCostFlow, disconnected maxFlow, assignment exact mapping, mismatched arc lengths error
        const infMcf = $.let(GoogleOr.minCostFlow({
            start_nodes: [0n],
            end_nodes: [1n],
            capacities: [5n],
            unit_costs: [1n],
            supplies: [10n, -10n],
        }));
        $(Assert.equal(infMcf.status, variant("infeasible", null)));

        const discMf = $.let(GoogleOr.maxFlow({
            start_nodes: [0n],
            end_nodes: [1n],
            capacities: [5n],
            source: 0n,
            sink: 2n,
        }));
        $(Assert.equal(discMf.total_flow, 0n));

        const asgn = $.let(GoogleOr.assignment({
            costs: [[10n, 2n, 9n], [3n, 8n, 7n], [9n, 7n, 1n]],
        }));
        $(Assert.equal(asgn.status, variant("optimal", null)));
        $(Assert.equal(asgn.total_cost, 6n));
        $(Assert.equal(asgn.assignments.length(), 3n));
        $(Assert.equal(asgn.assignments.get(0n).task, 1n));
        $(Assert.equal(asgn.assignments.get(1n).task, 0n));
        $(Assert.equal(asgn.assignments.get(2n).task, 2n));

        // Mismatched arc array lengths throw on both runners
        $(Assert.throws(GoogleOr.minCostFlow({
            start_nodes: [0n, 1n],
            end_nodes: [1n],
            capacities: [5n, 5n],
            unit_costs: [1n, 1n],
            supplies: [5n, -5n],
        }), /length|entry per arc/i));
        $(Assert.throws(GoogleOr.maxFlow({
            start_nodes: [0n, 1n],
            end_nodes: [1n, 2n],
            capacities: [5n],
            source: 0n,
            sink: 2n,
        }), /length|entry per arc/i));
    });

    // ========================================================================
    // Lexicographic Incremental MathOpt LP/MIP Solvers (#1971)
    // ========================================================================

    test(linearEx.linearSolveColumnsLexicographicExample.description, $ => {
        $(Assert.equal(linearEx.linearSolveColumnsLexicographicExample.fn(), linearEx.linearSolveColumnsLexicographicExample.returns));
    });

    test(linearEx.linearSolveLexicographicExample.description, $ => {
        $(Assert.equal(linearEx.linearSolveLexicographicExample.fn(), linearEx.linearSolveLexicographicExample.returns));
    });

    test("lexicographic #1: multi-pass max/min/max tie-breaking across degenerate faces (columnar + named)", $ => {
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        // x0, x1, x2 in [0, 10]; x0 + x1 + x2 <= 10; x0 + 2*x1 <= 12
        // Pass 1: max x0 + x1 + x2 -> 10 (face x0+x1+x2 = 10)
        // Pass 2: min x2           -> 0  (face x0+x1 = 10, x2 = 0, x1 in [0, 2])
        // Pass 3: max x1           -> 2  (unique optimum x0=8, x1=2, x2=0)
        const colModel = $.const({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([10.0, 10.0, 10.0]),
            var_integer: new Uint8ClampedArray([0, 0, 0]),
            row_lower: new Float64Array([-Infinity, -Infinity]),
            row_upper: new Float64Array([10.0, 12.0]),
            row_ptr: new BigInt64Array([0n, 3n, 5n]),
            col_ix: new BigInt64Array([0n, 1n, 2n, 0n, 1n]),
            coeff: new Float64Array([1.0, 1.0, 1.0, 1.0, 2.0]),
            lazy_row_lower: new Float64Array([]),
            lazy_row_upper: new Float64Array([]),
            lazy_row_ptr: new BigInt64Array([0n]),
            lazy_col_ix: new BigInt64Array([]),
            lazy_coeff: new Float64Array([]),
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const colPasses = $.const([
            {
                name: "p1_max_sum",
                obj_col_ix: new BigInt64Array([0n, 1n, 2n]),
                obj_coeff: new Float64Array([1.0, 1.0, 1.0]),
                maximize: true,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2_min_x2",
                obj_col_ix: new BigInt64Array([2n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: false,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p3_max_x1",
                obj_col_ix: new BigInt64Array([1n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const colRes = $.const(GoogleOr.linearSolveColumnsLexicographic(colModel, colPasses, cfg));
        $(Assert.equal(colRes.status, variant("optimal", null)));
        $(Assert.equal(colRes.pass_results.size(), 3n));
        $(Assert.equal(colRes.values.length(), 3n));
        $(Assert.less(colRes.values.get(0n).subtract(8.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(1n).subtract(2.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(2n).abs(), 1e-5));
        $(Assert.less(colRes.pass_results.get(0n).objective_value.unwrap().subtract(10.0).abs(), 1e-5));
        $(Assert.less(colRes.pass_results.get(1n).objective_value.unwrap().abs(), 1e-5));
        $(Assert.less(colRes.pass_results.get(2n).objective_value.unwrap().subtract(2.0).abs(), 1e-5));

        const namedModel = $.const({
            variables: [
                { name: "x0", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
                { name: "x1", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
                { name: "x2", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
            ],
            constraints: [
                {
                    terms: [{ var: "x0", coeff: 1.0 }, { var: "x1", coeff: 1.0 }, { var: "x2", coeff: 1.0 }],
                    lower_bound: -Infinity,
                    upper_bound: 10.0,
                },
                {
                    terms: [{ var: "x0", coeff: 1.0 }, { var: "x1", coeff: 2.0 }],
                    lower_bound: -Infinity,
                    upper_bound: 12.0,
                },
            ],
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexModelType);

        const namedPasses = $.const([
            {
                name: "p1_max_sum",
                objective: { terms: [{ var: "x0", coeff: 1.0 }, { var: "x1", coeff: 1.0 }, { var: "x2", coeff: 1.0 }], maximize: true },
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2_min_x2",
                objective: { terms: [{ var: "x2", coeff: 1.0 }], maximize: false },
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p3_max_x1",
                objective: { terms: [{ var: "x1", coeff: 1.0 }], maximize: true },
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexPassType));

        const namedRes = $.const(GoogleOr.linearSolveLexicographic(namedModel, namedPasses, cfg));
        $(Assert.equal(namedRes.status, variant("optimal", null)));
        $(Assert.equal(namedRes.pass_results.size(), 3n));
        $(Assert.less(namedRes.assignments.get("x0").subtract(8.0).abs(), 1e-5));
        $(Assert.less(namedRes.assignments.get("x1").subtract(2.0).abs(), 1e-5));
        // x2 is at most Pass 2's lock tolerance (<= 1e-6); exact zero omission is verified in #9 and #10
        $(Assert.less(namedRes.assignments.tryGet("x2").match({ some: (_$, v) => v, none: () => 0.0 }), 1e-5));
        $(Assert.less(namedRes.pass_results.get(0n).objective_value.unwrap().subtract(10.0).abs(), 1e-5));
        $(Assert.less(namedRes.pass_results.get(1n).objective_value.unwrap().abs(), 1e-5));
        $(Assert.less(namedRes.pass_results.get(2n).objective_value.unwrap().subtract(2.0).abs(), 1e-5));
    });

    test("lexicographic #2: multi-group lock_groups with use_objective_value=false decouples scale vs combined lock", $ => {
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        // x0 in [0, 10], x1 in [0, 1], x2 in [0, 10], static: x1 + x2 <= 1
        // Pass 1: max 1e4*x0 + 1e-2*x1 -> x0=10, x1=1, x2=0, obj=1e5 + 1e-2
        // Pass 2: max x2
        const model = $.const({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([10.0, 1.0, 10.0]),
            var_integer: new Uint8ClampedArray([0, 0, 0]),
            row_lower: new Float64Array([-Infinity]),
            row_upper: new Float64Array([1.0]),
            row_ptr: new BigInt64Array([0n, 2n]),
            col_ix: new BigInt64Array([1n, 2n]),
            coeff: new Float64Array([1.0, 1.0]),
            lazy_row_lower: new Float64Array([]),
            lazy_row_upper: new Float64Array([]),
            lazy_row_ptr: new BigInt64Array([]),
            lazy_col_ix: new BigInt64Array([]),
            lazy_coeff: new Float64Array([]),
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        // Decoupled lock groups (use_objective_value=false): x1 cannot degrade beyond 1e-6
        const decoupledPasses = $.const([
            {
                name: "p1",
                obj_col_ix: new BigInt64Array([0n, 1n]),
                obj_coeff: new Float64Array([1e4, 1e-2]),
                maximize: true,
                lock: true,
                lock_groups: some([
                    {
                        col_ix: new BigInt64Array([0n]),
                        coeff: new Float64Array([1.0]),
                        maximize: true,
                        rel_tolerance: 1e-6,
                        abs_tolerance: 1e-6,
                        use_objective_value: false,
                    },
                    {
                        col_ix: new BigInt64Array([1n]),
                        coeff: new Float64Array([1.0]),
                        maximize: true,
                        rel_tolerance: 1e-6,
                        abs_tolerance: 1e-6,
                        use_objective_value: false,
                    },
                ]),
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2",
                obj_col_ix: new BigInt64Array([2n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const decRes = $.const(GoogleOr.linearSolveColumnsLexicographic(model, decoupledPasses, cfg));
        $(Assert.equal(decRes.status, variant("optimal", null)));
        $(Assert.greater(decRes.values.get(1n), 1.0 - 1e-5));
        $(Assert.less(decRes.values.get(2n), 1e-5));

        // Combined lock (use_objective_value=true): 1e-6 * 1e5 = 0.1 > 1e-2, so x2 steals all of x1
        const combinedPasses = $.const([
            {
                name: "p1",
                obj_col_ix: new BigInt64Array([0n, 1n]),
                obj_coeff: new Float64Array([1e4, 1e-2]),
                maximize: true,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2",
                obj_col_ix: new BigInt64Array([2n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const combRes = $.const(GoogleOr.linearSolveColumnsLexicographic(model, combinedPasses, cfg));
        $(Assert.equal(combRes.status, variant("optimal", null)));
        $(Assert.less(combRes.values.get(1n), 1e-5));
        $(Assert.greater(combRes.values.get(2n), 0.99));

        // Named API parity for decoupled lock_groups
        const namedModel = $.const({
            variables: [
                { name: "x0", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
                { name: "x1", lower_bound: 0.0, upper_bound: 1.0, is_integer: false },
                { name: "x2", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
            ],
            constraints: [
                { terms: [{ var: "x1", coeff: 1.0 }, { var: "x2", coeff: 1.0 }], lower_bound: -Infinity, upper_bound: 1.0 },
            ],
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexModelType);
        const namedPasses = $.const([
            {
                name: "p1",
                objective: { terms: [{ var: "x0", coeff: 1e4 }, { var: "x1", coeff: 1e-2 }], maximize: true },
                lock: true,
                lock_groups: some([
                    { terms: [{ var: "x0", coeff: 1.0 }], maximize: true, rel_tolerance: 1e-6, abs_tolerance: 1e-6, use_objective_value: false },
                    { terms: [{ var: "x1", coeff: 1.0 }], maximize: true, rel_tolerance: 1e-6, abs_tolerance: 1e-6, use_objective_value: false },
                ]),
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2",
                objective: { terms: [{ var: "x2", coeff: 1.0 }], maximize: true },
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexPassType));
        const namedDecRes = $.const(GoogleOr.linearSolveLexicographic(namedModel, namedPasses, cfg));
        $(Assert.equal(namedDecRes.status, variant("optimal", null)));
        $(Assert.greater(namedDecRes.assignments.get("x1"), 1.0 - 1e-5));
    });

    test("lexicographic #3: objective scale normalization round-trip at 1e-7 and 1e7 scales", $ => {
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        const model = $.const({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([5.0, 5.0]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([-Infinity]),
            row_upper: new Float64Array([6.0]),
            row_ptr: new BigInt64Array([0n, 2n]),
            col_ix: new BigInt64Array([0n, 1n]),
            coeff: new Float64Array([1.0, 1.0]),
            lazy_row_lower: new Float64Array([]),
            lazy_row_upper: new Float64Array([]),
            lazy_row_ptr: new BigInt64Array([]),
            lazy_col_ix: new BigInt64Array([]),
            lazy_coeff: new Float64Array([]),
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const passes = $.const([
            {
                name: "tiny_scale",
                obj_col_ix: new BigInt64Array([0n, 1n]),
                obj_coeff: new Float64Array([1e-7, 1e-7]),
                maximize: true,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-13,
                abs_tolerance: 1e-13,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "huge_scale",
                obj_col_ix: new BigInt64Array([1n]),
                obj_coeff: new Float64Array([1e7]),
                maximize: false,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "unit_scale",
                obj_col_ix: new BigInt64Array([0n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const res = $.const(GoogleOr.linearSolveColumnsLexicographic(model, passes, cfg));
        $(Assert.equal(res.status, variant("optimal", null)));
        $(Assert.less(res.pass_results.get(0n).objective_value.unwrap().subtract(6e-7).abs(), 1e-12));
        $(Assert.less(res.pass_results.get(1n).objective_value.unwrap().subtract(1e7).abs(), 10.0));
        $(Assert.less(res.pass_results.get(2n).objective_value.unwrap().subtract(5.0).abs(), 1e-5));
        $(Assert.less(res.values.get(0n).subtract(5.0).abs(), 1e-5));
        $(Assert.less(res.values.get(1n).subtract(1.0).abs(), 1e-5));
    });

    test("lexicographic #4: lazy constraints with island_midpoint=false (<=, >=, and ranged [lb, ub]) match static solve", $ => {
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        // 3 vars in [0, 10], maximize 3*x0 + 2*x1 - x2
        // Lazy group 0: x0 + x1 <= 6, x2 >= 3
        // Lazy group 1: 4 <= x0 + x2 <= 7, x1 <= 4
        // Optimum: x0=4, x1=2, x2=3, obj=13
        const colModel = $.const({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([10.0, 10.0, 10.0]),
            var_integer: new Uint8ClampedArray([0, 0, 0]),
            row_lower: new Float64Array([]),
            row_upper: new Float64Array([]),
            row_ptr: new BigInt64Array([]),
            col_ix: new BigInt64Array([]),
            coeff: new Float64Array([]),
            lazy_row_lower: new Float64Array([-Infinity, 3.0, 4.0, -Infinity]),
            lazy_row_upper: new Float64Array([6.0, Infinity, 7.0, 4.0]),
            lazy_row_ptr: new BigInt64Array([0n, 2n, 3n, 5n, 6n]),
            lazy_col_ix: new BigInt64Array([0n, 1n, 2n, 0n, 2n, 1n]),
            lazy_coeff: new Float64Array([1.0, 1.0, 1.0, 1.0, 1.0, 1.0]),
            lazy_groups: [
                { start: 0n, end: 2n, island_midpoint: false },
                { start: 2n, end: 4n, island_midpoint: false },
            ],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const colPasses = $.const([
            {
                name: "p1",
                obj_col_ix: new BigInt64Array([0n, 1n, 2n]),
                obj_coeff: new Float64Array([3.0, 2.0, -1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const colRes = $.const(GoogleOr.linearSolveColumnsLexicographic(colModel, colPasses, cfg));
        $(Assert.equal(colRes.status, variant("optimal", null)));
        $(Assert.greater(colRes.pass_results.get(0n).cut_rounds, 1n));
        $(Assert.greater(colRes.pass_results.get(0n).cuts_added, 0n));
        $(Assert.less(colRes.pass_results.get(0n).objective_value.unwrap().subtract(13.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(0n).subtract(4.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(1n).subtract(2.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(2n).subtract(3.0).abs(), 1e-5));

        // Compare against all constraints loaded statically
        const staticModel = $.const({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([10.0, 10.0, 10.0]),
            var_integer: new Uint8ClampedArray([0, 0, 0]),
            row_lower: new Float64Array([-Infinity, 3.0, 4.0, -Infinity]),
            row_upper: new Float64Array([6.0, Infinity, 7.0, 4.0]),
            row_ptr: new BigInt64Array([0n, 2n, 3n, 5n, 6n]),
            col_ix: new BigInt64Array([0n, 1n, 2n, 0n, 2n, 1n]),
            coeff: new Float64Array([1.0, 1.0, 1.0, 1.0, 1.0, 1.0]),
            objective: new Float64Array([3.0, 2.0, -1.0]),
            maximize: true,
        }, LinearModelColumnsType);
        const staticRes = $.const(GoogleOr.linearSolveColumns(staticModel, {
            solver: some(variant("glop", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }));
        $(Assert.less(colRes.pass_results.get(0n).objective_value.unwrap().subtract(staticRes.objective_value.unwrap()).abs(), 1e-5));

        // Named API parity
        const namedModel = $.const({
            variables: [
                { name: "x0", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
                { name: "x1", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
                { name: "x2", lower_bound: 0.0, upper_bound: 10.0, is_integer: false },
            ],
            constraints: [],
            lazy_groups: [
                {
                    constraints: [
                        { terms: [{ var: "x0", coeff: 1.0 }, { var: "x1", coeff: 1.0 }], lower_bound: -Infinity, upper_bound: 6.0 },
                        { terms: [{ var: "x2", coeff: 1.0 }], lower_bound: 3.0, upper_bound: Infinity },
                    ],
                    island_midpoint: false,
                },
                {
                    constraints: [
                        { terms: [{ var: "x0", coeff: 1.0 }, { var: "x2", coeff: 1.0 }], lower_bound: 4.0, upper_bound: 7.0 },
                        { terms: [{ var: "x1", coeff: 1.0 }], lower_bound: -Infinity, upper_bound: 4.0 },
                    ],
                    island_midpoint: false,
                },
            ],
            lazy_tolerance: 1e-6,
        }, LinearLexModelType);
        const namedPasses = $.const([
            {
                name: "p1",
                objective: { terms: [{ var: "x0", coeff: 3.0 }, { var: "x1", coeff: 2.0 }, { var: "x2", coeff: -1.0 }], maximize: true },
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexPassType));
        const namedRes = $.const(GoogleOr.linearSolveLexicographic(namedModel, namedPasses, cfg));
        $(Assert.equal(namedRes.status, variant("optimal", null)));
        $(Assert.less(namedRes.pass_results.get(0n).objective_value.unwrap().subtract(13.0).abs(), 1e-5));
        $(Assert.less(namedRes.assignments.get("x0").subtract(4.0).abs(), 1e-5));
        $(Assert.less(namedRes.assignments.get("x1").subtract(2.0).abs(), 1e-5));
        $(Assert.less(namedRes.assignments.get("x2").subtract(3.0).abs(), 1e-5));
    });

    test("lexicographic #5: lazy constraints with island_midpoint=true select exact midpoints and split on active rows", $ => {
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        // 15 vars x_0..x_14 in [0, 1], maximize sum(x_j).
        // 15 lazy rows: x_r <= ub_r with two 5-row equal-violation plateaus:
        // [1..5] (ub=0.2, viol=0.8) and [9..13] (ub=0.4, viol=0.6); others ub=1.0.
        // Round 1 adds midpoints 3, 11 (2 cuts).
        // Round 2 sees [1,2],[4,5] split by active 3, and [9,10],[12,13] split by active 11 -> adds 2, 5, 10, 13 (4 cuts).
        // Round 3 adds singletons 1, 4, 9, 12 (4 cuts).
        // Round 4 converges (0 cuts) -> cut_rounds=4, cuts_added=10, obj=8.0.
        const ubs = new Float64Array([1.0, 0.2, 0.2, 0.2, 0.2, 0.2, 1.0, 1.0, 1.0, 0.4, 0.4, 0.4, 0.4, 0.4, 1.0]);
        const colModel = $.const({
            var_lower: new Float64Array(15).fill(0.0),
            var_upper: new Float64Array(15).fill(1.0),
            var_integer: new Uint8ClampedArray(15).fill(0),
            row_lower: new Float64Array([]),
            row_upper: new Float64Array([]),
            row_ptr: new BigInt64Array([]),
            col_ix: new BigInt64Array([]),
            coeff: new Float64Array([]),
            lazy_row_lower: new Float64Array(15).fill(-Infinity),
            lazy_row_upper: ubs,
            lazy_row_ptr: new BigInt64Array([0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n, 14n, 15n]),
            lazy_col_ix: new BigInt64Array([0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n, 14n]),
            lazy_coeff: new Float64Array(15).fill(1.0),
            lazy_groups: [{ start: 0n, end: 15n, island_midpoint: true }],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const colPasses = $.const([
            {
                name: "islands",
                obj_col_ix: new BigInt64Array([0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n, 14n]),
                obj_coeff: new Float64Array(15).fill(1.0),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const colRes = $.const(GoogleOr.linearSolveColumnsLexicographic(colModel, colPasses, cfg));
        $(Assert.equal(colRes.status, variant("optimal", null)));
        $(Assert.equal(colRes.pass_results.get(0n).cut_rounds, 4n));
        $(Assert.equal(colRes.pass_results.get(0n).cuts_added, 10n));
        $(Assert.less(colRes.pass_results.get(0n).objective_value.unwrap().subtract(8.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(3n).subtract(0.2).abs(), 1e-5));
        $(Assert.less(colRes.values.get(11n).subtract(0.4).abs(), 1e-5));
        $(Assert.less(colRes.values.get(7n).subtract(1.0).abs(), 1e-5));
    });

    test("lexicographic #6: basis warm-start preserves zero-objective stability across 1000+ lazy-coupled variables", $ => {
        const nZero = 1000n;
        const nVars = 1002n;
        const vLo = $.const(East.Vector.fill(nVars, 0.0));
        const vHi = $.const(East.Vector.fill(nVars, 10.0));
        const vInt = $.const(East.Vector.fill(nVars, false));
        // 100 lazy constraints over groups of 10 zero-objective variables: sum <= 1.0,
        // plus loose static bounds sum <= 100.0 (coupling the 1,000 vars into the static matrix)
        const nLazy = 100n;
        const lPtrArr = $.let(East.value([0n], ArrayType(IntegerType)));
        const lColArr = $.let(East.value([], ArrayType(IntegerType)));
        const lCfArr = $.let(East.value([], ArrayType(FloatType)));
        const sRowLo = $.let(East.value([], ArrayType(FloatType)));
        const sRowHi = $.let(East.value([], ArrayType(FloatType)));
        const sPtrArr = $.let(East.value([0n], ArrayType(IntegerType)));
        const sColArr = $.let(East.value([], ArrayType(IntegerType)));
        const sCfArr = $.let(East.value([], ArrayType(FloatType)));
        $.for(East.Array.range(0n, nLazy), ($b, r) => {
            $b(sRowLo.pushLast(-Infinity));
            $b(sRowHi.pushLast(100.0));
            $b.for(East.Array.range(0n, 10n), ($c, k) => {
                const ci = $c.const(r.multiply(10n).add(k));
                $c(lColArr.pushLast(ci));
                $c(lCfArr.pushLast(1.0));
                $c(sColArr.pushLast(ci));
                $c(sCfArr.pushLast(1.0));
            });
            const end = $b.const(r.add(1n).multiply(10n));
            $b(lPtrArr.pushLast(end));
            $b(sPtrArr.pushLast(end));
        });
        $(sRowLo.pushLast(-Infinity));
        $(sRowHi.pushLast(10.0));
        $(sColArr.pushLast(1000n));
        $(sColArr.pushLast(1001n));
        $(sCfArr.pushLast(1.0));
        $(sCfArr.pushLast(1.0));
        $(sPtrArr.pushLast(1002n));

        const model = $.const({
            var_lower: vLo,
            var_upper: vHi,
            var_integer: vInt,
            row_lower: East.Vector.fromArray(sRowLo),
            row_upper: East.Vector.fromArray(sRowHi),
            row_ptr: East.Vector.fromArray(sPtrArr),
            col_ix: East.Vector.fromArray(sColArr),
            coeff: East.Vector.fromArray(sCfArr),
            lazy_row_lower: East.Vector.fill(nLazy, -Infinity),
            lazy_row_upper: East.Vector.fill(nLazy, 1.0),
            lazy_row_ptr: East.Vector.fromArray(lPtrArr),
            lazy_col_ix: East.Vector.fromArray(lColArr),
            lazy_coeff: East.Vector.fromArray(lCfArr),
            lazy_groups: [{ start: 0n, end: nLazy, island_midpoint: false }],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const passes = $.const([
            {
                name: "p1_active",
                obj_col_ix: new BigInt64Array([1000n, 1001n]),
                obj_coeff: new Float64Array([-1.0, -1.0]),
                maximize: false,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2_tiebreak",
                obj_col_ix: new BigInt64Array([1000n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        const res = $.const(GoogleOr.linearSolveColumnsLexicographic(model, passes, cfg));
        $(Assert.equal(res.status, variant("optimal", null)));
        $(Assert.equal(res.pass_results.get(0n).warm_started, false));
        $(Assert.equal(res.pass_results.get(0n).cuts_added, 0n));
        $(Assert.equal(res.pass_results.get(1n).warm_started, true));
        $(Assert.equal(res.pass_results.get(1n).cuts_added, 0n));
        $(Assert.less(res.values.get(nZero).subtract(10.0).abs(), 1e-5));
        $(Assert.less(res.values.get(1001n).abs(), 1e-5));
    });

    test("lexicographic #7: halt_on_failure=true preserves prior feasible solution vs halt_on_failure=false", $ => {
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        // Pass 1 maximizes 2*x0 (x0 in [0, 5] -> obj=10) and locks 1*x0 >= 10 (impossible -> Pass 2 infeasible).
        const colModel = $.const({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([5.0, 5.0]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([]),
            row_upper: new Float64Array([]),
            row_ptr: new BigInt64Array([]),
            col_ix: new BigInt64Array([]),
            coeff: new Float64Array([]),
            lazy_row_lower: new Float64Array([]),
            lazy_row_upper: new Float64Array([]),
            lazy_row_ptr: new BigInt64Array([]),
            lazy_col_ix: new BigInt64Array([]),
            lazy_coeff: new Float64Array([]),
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const mkPasses = (halt: boolean) => [
            {
                name: "p1_ok",
                obj_col_ix: new BigInt64Array([0n]),
                obj_coeff: new Float64Array([2.0]),
                maximize: true,
                lock: true,
                lock_groups: some([
                    {
                        col_ix: new BigInt64Array([0n]),
                        coeff: new Float64Array([1.0]),
                        maximize: true,
                        rel_tolerance: 1e-6,
                        abs_tolerance: 1e-6,
                        use_objective_value: true,
                    },
                ]),
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2_infeasible",
                obj_col_ix: new BigInt64Array([1n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: halt,
            },
            {
                name: "p3_skipped",
                obj_col_ix: new BigInt64Array([0n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: false,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ];

        const resHalt = $.const(GoogleOr.linearSolveColumnsLexicographic(
            colModel,
            $.const(mkPasses(true), ArrayType(LinearLexColumnsPassType)),
            cfg,
        ));
        $(Assert.equal(resHalt.status, variant("feasible", null)));
        $(Assert.equal(resHalt.pass_results.size(), 2n));
        $(Assert.equal(resHalt.pass_results.get(0n).status, variant("optimal", null)));
        $(Assert.equal(resHalt.pass_results.get(1n).status, variant("infeasible", null)));
        $(Assert.equal(resHalt.values.length(), 2n));
        $(Assert.less(resHalt.values.get(0n).subtract(5.0).abs(), 1e-5));

        const resFail = $.const(GoogleOr.linearSolveColumnsLexicographic(
            colModel,
            $.const(mkPasses(false), ArrayType(LinearLexColumnsPassType)),
            cfg,
        ));
        $(Assert.equal(resFail.status, variant("infeasible", null)));
        $(Assert.equal(resFail.pass_results.size(), 2n));
    });

    test("lexicographic #8: ill-conditioned LP with GLOP->HiGHS fallback and direct HiGHS with threads=some(4)", $ => {
        const model = $.const({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([1e4, 1e4, 1e4]),
            var_integer: new Uint8ClampedArray([0, 0, 0]),
            row_lower: new Float64Array([-Infinity, -Infinity]),
            row_upper: new Float64Array([1e5, 1.0]),
            row_ptr: new BigInt64Array([0n, 2n, 4n]),
            col_ix: new BigInt64Array([0n, 1n, 1n, 2n]),
            coeff: new Float64Array([1e5, 1.0, 1e-5, 1.0]),
            lazy_row_lower: new Float64Array([]),
            lazy_row_upper: new Float64Array([]),
            lazy_row_ptr: new BigInt64Array([]),
            lazy_col_ix: new BigInt64Array([]),
            lazy_coeff: new Float64Array([]),
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const passes = $.const([
            {
                name: "p1",
                obj_col_ix: new BigInt64Array([0n, 2n]),
                obj_coeff: new Float64Array([1e5, 1.0]),
                maximize: true,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "p2",
                obj_col_ix: new BigInt64Array([1n]),
                obj_coeff: new Float64Array([1e-5]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-7,
                abs_tolerance: 1e-7,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        // GLOP primary with HiGHS fallback and threads=some(4)
        const resGlopFb = $.const(GoogleOr.linearSolveColumnsLexicographic(model, passes, {
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: some(10.0),
            relative_gap_limit: none,
            lp_algorithm: some(variant("dual_simplex", null)),
            presolve_first_pass: some(true),
            threads: some(4n),
            log_passes: some(false),
        }));
        $(Assert.equal(resGlopFb.status, variant("optimal", null)));
        $(Assert.less(resGlopFb.pass_results.get(0n).objective_value.unwrap().subtract(1e5 + 1.0).abs(), 1e-2));

        // Direct HiGHS with threads=some(4) (must silently omit unsupported HiGHS threads param)
        const resHighsTh = $.const(GoogleOr.linearSolveColumnsLexicographic(model, passes, {
            solver: some(variant("highs", null)),
            fallback_solver: some(variant("glop", null)),
            max_time_seconds: some(10.0),
            relative_gap_limit: none,
            lp_algorithm: some(variant("dual_simplex", null)),
            presolve_first_pass: some(true),
            threads: some(4n),
            log_passes: some(false),
        }));
        $(Assert.equal(resHighsTh.status, variant("optimal", null)));
        $(Assert.equal(resHighsTh.pass_results.get(1n).warm_started, true));

        // Direct HiGHS with barrier and without threads
        const resHighsBar = $.const(GoogleOr.linearSolveColumnsLexicographic(model, passes, {
            solver: some(variant("highs", null)),
            fallback_solver: none,
            max_time_seconds: some(10.0),
            relative_gap_limit: none,
            lp_algorithm: some(variant("barrier", null)),
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }));
        $(Assert.equal(resHighsBar.status, variant("optimal", null)));
    });

    test("lexicographic #9: mixed-integer lexicographic MIP with lazy cuts routes glop->GSCIP and skips LP basis", $ => {
        // 3 binary vars x0, x1, x2 in [0, 1]; static: 2*x0 + 2*x1 + 3*x2 <= 5; lazy: x0 + x1 <= 1
        // Pass 1: max 4*x0 + 4*x1 + 5*x2 (lock=true) -> after lazy cut, opt=9 ({1,0,1} or {0,1,1})
        // Pass 2: max x1 -> unique integer optimum [0, 1, 1], obj=1
        const cfg = $.const({
            solver: some(variant("glop", null)),
            fallback_solver: some(variant("highs", null)),
            max_time_seconds: some(10.0),
            relative_gap_limit: some(1e-4),
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        const colModel = $.const({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([1.0, 1.0, 1.0]),
            var_integer: new Uint8ClampedArray([1, 1, 1]),
            row_lower: new Float64Array([-Infinity]),
            row_upper: new Float64Array([5.0]),
            row_ptr: new BigInt64Array([0n, 3n]),
            col_ix: new BigInt64Array([0n, 1n, 2n]),
            coeff: new Float64Array([2.0, 2.0, 3.0]),
            lazy_row_lower: new Float64Array([-Infinity]),
            lazy_row_upper: new Float64Array([1.0]),
            lazy_row_ptr: new BigInt64Array([0n, 2n]),
            lazy_col_ix: new BigInt64Array([0n, 1n]),
            lazy_coeff: new Float64Array([1.0, 1.0]),
            lazy_groups: [{ start: 0n, end: 1n, island_midpoint: false }],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const colPasses = $.const([
            {
                name: "mip_p1",
                obj_col_ix: new BigInt64Array([0n, 1n, 2n]),
                obj_coeff: new Float64Array([4.0, 4.0, 5.0]),
                maximize: true,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "mip_p2",
                obj_col_ix: new BigInt64Array([1n]),
                obj_coeff: new Float64Array([1.0]),
                maximize: true,
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const colRes = $.const(GoogleOr.linearSolveColumnsLexicographic(colModel, colPasses, cfg));
        $(Assert.equal(colRes.status, variant("optimal", null)));
        $(Assert.equal(colRes.pass_results.get(0n).warm_started, false));
        $(Assert.equal(colRes.pass_results.get(1n).warm_started, false));
        $(Assert.less(colRes.pass_results.get(0n).objective_value.unwrap().subtract(9.0).abs(), 1e-5));
        $(Assert.less(colRes.pass_results.get(1n).objective_value.unwrap().subtract(1.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(0n).abs(), 1e-5));
        $(Assert.less(colRes.values.get(1n).subtract(1.0).abs(), 1e-5));
        $(Assert.less(colRes.values.get(2n).subtract(1.0).abs(), 1e-5));

        // Named MIP parity
        const namedModel = $.const({
            variables: [
                { name: "x0", lower_bound: 0.0, upper_bound: 1.0, is_integer: true },
                { name: "x1", lower_bound: 0.0, upper_bound: 1.0, is_integer: true },
                { name: "x2", lower_bound: 0.0, upper_bound: 1.0, is_integer: true },
            ],
            constraints: [
                { terms: [{ var: "x0", coeff: 2.0 }, { var: "x1", coeff: 2.0 }, { var: "x2", coeff: 3.0 }], lower_bound: -Infinity, upper_bound: 5.0 },
            ],
            lazy_groups: [
                {
                    constraints: [{ terms: [{ var: "x0", coeff: 1.0 }, { var: "x1", coeff: 1.0 }], lower_bound: -Infinity, upper_bound: 1.0 }],
                    island_midpoint: false,
                },
            ],
            lazy_tolerance: 1e-6,
        }, LinearLexModelType);
        const namedPasses = $.const([
            {
                name: "mip_p1",
                objective: { terms: [{ var: "x0", coeff: 4.0 }, { var: "x1", coeff: 4.0 }, { var: "x2", coeff: 5.0 }], maximize: true },
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
            {
                name: "mip_p2",
                objective: { terms: [{ var: "x1", coeff: 1.0 }], maximize: true },
                lock: false,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexPassType));
        const namedRes = $.const(GoogleOr.linearSolveLexicographic(namedModel, namedPasses, cfg));
        $(Assert.equal(namedRes.status, variant("optimal", null)));
        $(Assert.equal(namedRes.assignments.has("x0"), false));
        $(Assert.less(namedRes.assignments.get("x1").subtract(1.0).abs(), 1e-5));
        $(Assert.less(namedRes.assignments.get("x2").subtract(1.0).abs(), 1e-5));
    });

    test("lexicographic #10: edge cases — empty models, duplicate/cancelled terms, empty lazy rows, zero objective, time clamp", $ => {
        const cfg = $.const({
            solver: none,
            fallback_solver: none,
            max_time_seconds: some(5.0),
            relative_gap_limit: none,
            lp_algorithm: none,
            presolve_first_pass: some(true),
            threads: none,
            log_passes: some(false),
        }, LinearLexConfigType);

        // 0 vars -> optimal, empty pass_results & empty values
        const emptyCol = $.const({
            var_lower: new Float64Array([]),
            var_upper: new Float64Array([]),
            var_integer: new Uint8ClampedArray([]),
            row_lower: new Float64Array([]),
            row_upper: new Float64Array([]),
            row_ptr: new BigInt64Array([]),
            col_ix: new BigInt64Array([]),
            coeff: new Float64Array([]),
            lazy_row_lower: new Float64Array([]),
            lazy_row_upper: new Float64Array([]),
            lazy_row_ptr: new BigInt64Array([]),
            lazy_col_ix: new BigInt64Array([]),
            lazy_coeff: new Float64Array([]),
            lazy_groups: [],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);
        const rEmptyVars = $.const(GoogleOr.linearSolveColumnsLexicographic(
            emptyCol,
            $.const([], ArrayType(LinearLexColumnsPassType)),
            cfg,
        ));
        $(Assert.equal(rEmptyVars.status, variant("optimal", null)));
        $(Assert.equal(rEmptyVars.pass_results.size(), 0n));
        $(Assert.equal(rEmptyVars.values.length(), 0n));

        // 0 vars named -> optimal, empty assignments
        const rEmptyNamed = $.const(GoogleOr.linearSolveLexicographic(
            $.const({ variables: [], constraints: [], lazy_groups: [], lazy_tolerance: 1e-6 }, LinearLexModelType),
            $.const([], ArrayType(LinearLexPassType)),
            cfg,
        ));
        $(Assert.equal(rEmptyNamed.status, variant("optimal", null)));
        $(Assert.equal(rEmptyNamed.pass_results.size(), 0n));
        $(Assert.equal(rEmptyNamed.assignments.size(), 0n));

        // Duplicate column indices + exact cancellations + empty lazy row + zero pass objective with lock=true + time clamp
        // Static row 0: (0.4 + 0.6)*x0 + (2.0 - 2.0)*x1 <= 3.0  -> x0 <= 3.0
        // Lazy row 0: empty (0 terms, -inf <= 0 <= 5.0)
        // Lazy row 1: (0.5 + 0.5)*x0 <= 2.0  -> x0 <= 2.0
        const edgeModel = $.const({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([10.0, 10.0]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([-Infinity]),
            row_upper: new Float64Array([3.0]),
            row_ptr: new BigInt64Array([0n, 4n]),
            col_ix: new BigInt64Array([0n, 0n, 1n, 1n]),
            coeff: new Float64Array([0.4, 0.6, 2.0, -2.0]),
            lazy_row_lower: new Float64Array([-Infinity, -Infinity]),
            lazy_row_upper: new Float64Array([5.0, 2.0]),
            lazy_row_ptr: new BigInt64Array([0n, 0n, 2n]),
            lazy_col_ix: new BigInt64Array([0n, 0n]),
            lazy_coeff: new Float64Array([0.5, 0.5]),
            lazy_groups: [{ start: 0n, end: 2n, island_midpoint: false }],
            lazy_tolerance: 1e-6,
        }, LinearLexColumnsModelType);

        const edgePasses = $.const([
            {
                name: "zero_obj_locked",
                obj_col_ix: new BigInt64Array([]),
                obj_coeff: new Float64Array([]),
                maximize: true,
                lock: true,
                lock_groups: none,
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: some(100.0), // clamped against global 5.0s
                halt_on_failure: false,
            },
            {
                name: "dup_obj_with_cancel",
                obj_col_ix: new BigInt64Array([0n, 0n, 1n, 1n]),
                obj_coeff: new Float64Array([0.25, 0.75, 1.0, -1.0]),
                maximize: true,
                lock: true,
                lock_groups: some([
                    {
                        col_ix: new BigInt64Array([0n, 0n, 1n, 1n]),
                        coeff: new Float64Array([0.5, 0.5, 3.0, -3.0]),
                        maximize: true,
                        rel_tolerance: 1e-6,
                        abs_tolerance: 1e-6,
                        use_objective_value: false,
                    },
                ]),
                rel_tolerance: 1e-6,
                abs_tolerance: 1e-6,
                max_time_seconds: none,
                halt_on_failure: false,
            },
        ], ArrayType(LinearLexColumnsPassType));

        const edgeRes = $.const(GoogleOr.linearSolveColumnsLexicographic(edgeModel, edgePasses, cfg));
        $(Assert.equal(edgeRes.status, variant("optimal", null)));
        $(Assert.equal(edgeRes.pass_results.size(), 2n));
        $(Assert.equal(edgeRes.values.length(), 2n));
        $(Assert.less(edgeRes.pass_results.get(1n).objective_value.unwrap().subtract(2.0).abs(), 1e-5));
        $(Assert.less(edgeRes.values.get(0n).subtract(2.0).abs(), 1e-5));
    });

}, { exportOnly: true });
