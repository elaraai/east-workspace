/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { East, BooleanType, some, none, example } from "@elaraai/east";
import { GoogleOr } from "@elaraai/east-py-datascience";

export const linearSolveResourceAllocation = example({
    keywords: ["google or", "linear", "linearSolve", "LP", "resource allocation", "production", "throughput", "mixed integer"],
    description: "Allocate production hours across product lines to maximize throughput given machine and labor constraints",
    fn: East.function([], BooleanType, ($) => {
        // 3 products: A, B, C
        // Profit: A=$5, B=$8, C=$6 per unit
        // Machine hours: A=2h, B=3h, C=1h — available: 18h
        // Labor hours: A=1h, B=2h, C=2h — available: 12h
        // Maximize profit
        const model = $.let({
            variables: [
                { name: "A", lower_bound: 0.0, upper_bound: 100.0, is_integer: false },
                { name: "B", lower_bound: 0.0, upper_bound: 100.0, is_integer: false },
                { name: "C", lower_bound: 0.0, upper_bound: 100.0, is_integer: false },
            ],
            constraints: [
                // Machine hours: 2A + 3B + 1C <= 18
                {
                    terms: [
                        { var: "A", coeff: 2.0 },
                        { var: "B", coeff: 3.0 },
                        { var: "C", coeff: 1.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 18.0,
                },
                // Labor hours: 1A + 2B + 2C <= 12
                {
                    terms: [
                        { var: "A", coeff: 1.0 },
                        { var: "B", coeff: 2.0 },
                        { var: "C", coeff: 2.0 },
                    ],
                    lower_bound: -1e20,
                    upper_bound: 12.0,
                },
            ],
            objective: {
                terms: [
                    { var: "A", coeff: 5.0 },
                    { var: "B", coeff: 8.0 },
                    { var: "C", coeff: 6.0 },
                ],
                maximize: true,
            },
        }, GoogleOr.Types.LinearModelType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, GoogleOr.Types.LinearConfigType);

        const result = $.let(GoogleOr.linearSolve(model, config));

        // Should find optimal allocation with positive objective
        return result.objective_value.match({
            some: ($, v) => v.greaterThan(0.0),
            none: ($) => false,
        });
    }),
    inputs: [],
    returns: true,
});

export const linearSolveMipRelativeGapLimit = example({
    keywords: ["google or", "linear", "linearSolve", "MIP", "mixed integer", "relative_gap_limit", "gap", "early stop", "optimality gap", "SCIP", "knapsack"],
    description: "Solve a 0/1 knapsack MIP with a 1% relative optimality-gap early-stop (relative_gap_limit)",
    fn: East.function([], BooleanType, ($) => {
        // 0/1 knapsack: values [6, 10, 12], weights [2, 4, 6], capacity 10.
        // Optimum picks items 1 and 2 (value 22, weight 10).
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
        }, GoogleOr.Types.LinearModelType);

        // relative_gap_limit stops branch-and-bound once the proven gap is
        // within 1% — for this small instance the incumbent is the true optimum.
        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: some(0.01),
            hints: none,
        }, GoogleOr.Types.LinearConfigType);

        const result = $.let(GoogleOr.linearSolve(model, config));

        // Optimum objective is 22 (items 1 + 2).
        return result.objective_value.match({
            some: ($, v) => v.greaterThanOrEqual(22.0),
            none: ($) => false,
        });
    }),
    inputs: [],
    returns: true,
});

export const linearSolveMipWarmStart = example({
    keywords: ["google or", "linear", "linearSolve", "MIP", "warm start", "solution hint", "hints", "SetHint", "SCIP", "receding horizon", "re-solve", "knapsack"],
    description: "Warm-start a knapsack MIP re-solve by hinting the previous solution (hints are advisory: the optimum is unchanged)",
    fn: East.function([], BooleanType, ($) => {
        // Same 0/1 knapsack: values [6, 10, 12], weights [2, 4, 6], capacity 10.
        // Optimum picks items 1 and 2 (value 22, weight 10).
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
        }, GoogleOr.Types.LinearModelType);

        // A receding-horizon loop re-solves a near-identical model each epoch:
        // the previous epoch's solution is a near-feasible partial hint. "x9"
        // names a variable that dropped out of this epoch's model — unknown
        // names are ignored, not errors.
        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: some([
                { var: "x0", value: 0.0 },
                { var: "x1", value: 1.0 },
                { var: "x2", value: 1.0 },
                { var: "x9", value: 1.0 },
            ]),
        }, GoogleOr.Types.LinearConfigType);

        const result = $.let(GoogleOr.linearSolve(model, config));

        // Hints only guide the search: the returned optimum is still 22.
        return result.objective_value.match({
            some: ($, v) => v.equal(22.0),
            none: ($) => false,
        });
    }),
    inputs: [],
    returns: true,
});

export const linearSolveColumns = example({
    keywords: ["google or", "linear", "linearSolveColumns", "columns", "columnar", "vectors", "bulk", "LP", "production", "sparse rows"],
    description: "Allocate production hours with the linear program given in columns: the variables' bounds, the constraint rows and the objective as vectors",
    fn: East.function([], BooleanType, ($) => {
        // The resource allocation of linearSolveResourceAllocation, as columns:
        // variables A, B, C are indices 0, 1, 2; the two constraint rows hold
        // their terms at row_ptr[r] .. row_ptr[r + 1] of col_ix and coeff.
        const model = $.let({
            var_lower: new Float64Array([0.0, 0.0, 0.0]),
            var_upper: new Float64Array([100.0, 100.0, 100.0]),
            var_integer: new Uint8ClampedArray([0, 0, 0]),
            // machine hours: 2A + 3B + 1C <= 18; labor hours: 1A + 2B + 2C <= 12
            row_lower: new Float64Array([-1e20, -1e20]),
            row_upper: new Float64Array([18.0, 12.0]),
            row_ptr: new BigInt64Array([0n, 3n, 6n]),
            col_ix: new BigInt64Array([0n, 1n, 2n, 0n, 1n, 2n]),
            coeff: new Float64Array([2.0, 3.0, 1.0, 1.0, 2.0, 2.0]),
            // profit: 5A + 8B + 6C, maximized
            objective: new Float64Array([5.0, 8.0, 6.0]),
            maximize: true,
        }, GoogleOr.Types.LinearModelColumnsType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, GoogleOr.Types.LinearColumnsConfigType);

        const result = $.let(GoogleOr.linearSolveColumns(model, config));

        // The optimum the named form finds, and one value per variable
        return result.objective_value.match({
            some: ($, v) => v.greaterThan(0.0).and(() => result.values.length().equal(3n)),
            none: ($) => false,
        });
    }),
    inputs: [],
    returns: true,
});

export const linearSolveWithDuals = example({
    keywords: ["google or", "linear", "linearSolveWithDuals", "duals", "shadow price", "reduced cost", "column generation", "MathOpt", "LP"],
    description: "Solve a capacity-constrained minimization LP via MathOpt and read exact constraint duals (shadow prices) for column-generation pricing",
    fn: East.function([], BooleanType, ($) => {
        // Minimize -3x - 2y subject to:
        //   row 0 (binding): x + y <= 4
        //   row 1 (slack):   x + y <= 10
        //   0 <= x <= 3, 0 <= y <= 3
        // Optimum: x = 3, y = 1 (objective = -11).
        // Raw MathOpt duals: row 0 = -2 (shadow price max(0, -y_0) = 2), row 1 = 0.
        const model = $.let({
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
                {
                    terms: [{ var: "x", coeff: 1.0 }, { var: "y", coeff: 1.0 }],
                    lower_bound: -1e20,
                    upper_bound: 10.0,
                },
            ],
            objective: {
                terms: [{ var: "x", coeff: -3.0 }, { var: "y", coeff: -2.0 }],
                maximize: false,
            },
        }, GoogleOr.Types.LinearModelType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, GoogleOr.Types.LinearConfigType);

        const result = $.let(GoogleOr.linearSolveWithDuals(model, config));
        const shadow0 = $.let(East.max(East.value(0.0), result.row_duals.get(0n).negate()));
        const dual1 = $.let(result.row_duals.get(1n));
        // x is binding at its upper bound 3 (reduced cost -1); y is interior (reduced cost 0)
        const rcX = $.let(result.reduced_costs.get("x"));
        const rcY = $.let(result.reduced_costs.get("y"));

        return result.objective_value.match({
            some: ($, obj) => obj.add(11.0).abs().less(1e-6)
                .and(() => shadow0.subtract(2.0).abs().less(1e-6))
                .and(() => dual1.abs().less(1e-6))
                .and(() => rcX.add(1.0).abs().less(1e-6))
                .and(() => rcY.abs().less(1e-6)),
            none: ($) => false,
        });
    }),
    inputs: [],
    returns: true,
});

export const linearSolveColumnsWithDuals = example({
    keywords: ["google or", "linear", "linearSolveColumnsWithDuals", "columns", "columnar", "duals", "shadow price", "MathOpt", "LP"],
    description: "Solve a columnar LP via MathOpt and read primal values and constraint duals as dense vectors",
    fn: East.function([], BooleanType, ($) => {
        // Minimize -3x - 2y with x + y <= 4 (binding, dual = -2) and x + y <= 10 (slack, dual = 0),
        // 0 <= x <= 3, 0 <= y <= 3.
        const model = $.let({
            var_lower: new Float64Array([0.0, 0.0]),
            var_upper: new Float64Array([3.0, 3.0]),
            var_integer: new Uint8ClampedArray([0, 0]),
            row_lower: new Float64Array([-1e20, -1e20]),
            row_upper: new Float64Array([4.0, 10.0]),
            row_ptr: new BigInt64Array([0n, 2n, 4n]),
            col_ix: new BigInt64Array([0n, 1n, 0n, 1n]),
            coeff: new Float64Array([1.0, 1.0, 1.0, 1.0]),
            objective: new Float64Array([-3.0, -2.0]),
            maximize: false,
        }, GoogleOr.Types.LinearModelColumnsType);

        const config = $.let({
            solver: none,
            max_time_seconds: none,
            relative_gap_limit: none,
            hints: none,
        }, GoogleOr.Types.LinearColumnsConfigType);

        const result = $.let(GoogleOr.linearSolveColumnsWithDuals(model, config));
        const shadow0 = $.let(East.max(East.value(0.0), result.row_duals.get(0n).negate()));

        return result.objective_value.match({
            some: ($, obj) => obj.add(11.0).abs().less(1e-6)
                .and(() => result.values.length().equal(2n))
                .and(() => result.row_duals.length().equal(2n))
                .and(() => shadow0.subtract(2.0).abs().less(1e-6))
                .and(() => result.row_duals.get(1n).abs().less(1e-6)),
            none: ($) => false,
        });
    }),
    inputs: [],
    returns: true,
});
