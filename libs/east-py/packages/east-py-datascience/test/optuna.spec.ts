/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Optuna platform function tests
 *
 * Tests use describeEast following east-node conventions.
 * Tests export IR for Python to run (exportOnly: true).
 */
import { ArrayType, East, FloatType, variant, some, none } from "@elaraai/east";
import { describeEast, Assert } from "@elaraai/east-node-std";
import { Optuna, NamedParamType, ParamSpaceType } from "@elaraai/east-py-datascience";
import * as ex from "./optuna.examples.js";

describeEast("Optuna platform functions", (test) => {

    Assert.examples(test, { optunaTuneXgboost: ex.optunaTuneXgboost, optunaOptimizeMixed: ex.optunaOptimizeMixed, optunaOptimizeCategorical: ex.optunaOptimizeCategorical });

    test("optimize finds minimum of quadratic function", $ => {
        // Define objective: minimize (x - 2)^2
        // Minimum is at x = 2 with value 0
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const x = $.let(params.get(0n).value.unwrap('float'));
                // (x - 2)^2
                const diff = $.let(x.subtract(2.0));
                return $.return(diff.multiply(diff));
            }
        );

        // Search space: x in [0, 5]
        const search_space = $.let([
            {
                name: "x",
                kind: variant("float", null),
                low: some(0.0),
                high: some(5.0),
                choices: none,
            },
        ], ArrayType(ParamSpaceType));

        // Config
        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 30n,
            random_state: some(42n),
            pruner: none,
            initial_params: none,
        });

        // Run optimization
        const result = $.let(Optuna.optimize(search_space, objective, config));

        // Best score should be tight near 0 (minimum is 0 at x=2)
        $(Assert.less(result.best_score, East.value(0.05)));
        $(Assert.less(result.best_params.get(0n).value.unwrap('float').subtract(2.0).abs(), East.value(0.25)));
        // Should have run all trials with sequential trial_ids
        $(Assert.equal(result.trials.length(), 30n));
        $(Assert.equal(result.trials.get(0n).trial_id, 0n));
        $(Assert.equal(result.trials.get(29n).trial_id, 29n));
    });

    test("optimize with integer parameter", $ => {
        // Define objective: minimize (n - 5)^2
        // Minimum is at n = 5 with value 0
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const n = $.let(params.get(0n).value.unwrap('int').toFloat());
                // (n - 5)^2
                const diff = $.let(n.subtract(5.0));
                return $.return(diff.multiply(diff));
            }
        );

        // Search space: n in [0, 10]
        const search_space = $.let([
            {
                name: "n",
                kind: variant("int", null),
                low: some(0.0),
                high: some(10.0),
                choices: none,
            },
        ], ArrayType(ParamSpaceType));

        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 20n,
            random_state: some(123n),
            pruner: none,
            initial_params: none,
        });

        const result = $.let(Optuna.optimize(search_space, objective, config));

        // Best score should hit n=5 (score=0) or adjacent integer (score<=1)
        $(Assert.lessEqual(result.best_score, East.value(1.0)));
        $(Assert.equal(result.trials.length(), 20n));
    });

    test("optimize with categorical parameter", $ => {
        // Define objective: return score based on category
        // "best" -> 0, "good" -> 1, "bad" -> 2
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const catParam = $.let(params.get(0n));
                const catValue = $.let(catParam.value);
                const score = $.let(10.0);
                $.match(catValue, {
                    int: $ => $.assign(score, 10.0),
                    float: $ => $.assign(score, 10.0),
                    string: ($, s) => {
                        $.if(East.equal(s, "best"), $ => {
                            $.assign(score, 0.0);
                        }).elseIf(East.equal(s, "good"), $ => {
                            $.assign(score, 1.0);
                        }).elseIf(East.equal(s, "bad"), $ => {
                            $.assign(score, 2.0);
                        });
                    },
                    bool: $ => $.assign(score, 10.0),
                });
                return $.return(score);
            }
        );

        // Search space: category in ["best", "good", "bad"]
        const search_space = $.let([
            {
                name: "category",
                kind: variant("categorical", null),
                low: none,
                high: none,
                choices: some([
                    variant("string", "best"),
                    variant("string", "good"),
                    variant("string", "bad"),
                ]),
            },
        ], ArrayType(ParamSpaceType));

        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 15n,
            random_state: some(42n),
            pruner: none,
            initial_params: none,
        });

        const result = $.let(Optuna.optimize(search_space, objective, config));

        // Should find "best" category with score 0
        $(Assert.equal(result.best_score, 0.0));
        $(Assert.equal(result.best_params.get(0n).value.unwrap('string'), "best"));
    });

    test("optimize with maximize direction", $ => {
        // Define objective: maximize x (return x directly)
        // Maximum is at x = 10
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const x = $.let(params.get(0n).value.unwrap('float'));
                return $.return(x);
            }
        );

        const search_space = $.let([
            {
                name: "x",
                kind: variant("float", null),
                low: some(0.0),
                high: some(10.0),
                choices: none,
            },
        ], ArrayType(ParamSpaceType));

        const config = $.let({
            direction: some(variant("maximize", null)),
            n_trials: 20n,
            random_state: some(42n),
            pruner: none,
            initial_params: none,
        });

        const result = $.let(Optuna.optimize(search_space, objective, config));

        // Best score should be close to 10 (the maximum)
        $(Assert.greater(result.best_score, East.value(9.0)));
    });

    test("optimize with initial params (warm-start)", $ => {
        // Define objective: minimize (x - 2)^2 + (y - 3)^2
        // Minimum is at (2, 3) with value 0
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const x = $.let(params.get(0n).value.unwrap('float'));
                const y = $.let(params.get(1n).value.unwrap('float'));
                // (x - 2)^2 + (y - 3)^2
                const dx = $.let(x.subtract(2.0));
                const dy = $.let(y.subtract(3.0));
                return $.return(dx.multiply(dx).add(dy.multiply(dy)));
            }
        );

        // Search space: x in [0, 5], y in [0, 5]
        const search_space = $.let([
            {
                name: "x",
                kind: variant("float", null),
                low: some(0.0),
                high: some(5.0),
                choices: none,
            },
            {
                name: "y",
                kind: variant("float", null),
                low: some(0.0),
                high: some(5.0),
                choices: none,
            },
        ], ArrayType(ParamSpaceType));

        // Initial params close to optimal
        const init_params = $.let([
            { name: "x", value: variant("float", 1.9) },
            { name: "y", value: variant("float", 3.1) },
        ], ArrayType(NamedParamType));

        // Config with initial params
        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 10n,
            random_state: some(42n),
            pruner: none,
            initial_params: some(init_params),
        });

        const result = $.let(Optuna.optimize(search_space, objective, config));

        // The initial point (1.9, 3.1) has score 0.01 + 0.01 = 0.02, so best_score <= 0.020001
        $(Assert.lessEqual(result.best_score, East.value(0.020001)));
        // First trial must use the exact enqueued initial params
        $(Assert.equal(result.trials.length(), 10n));
        const t0 = $.let(result.trials.get(0n));
        $(Assert.equal(t0.trial_id, 0n));
        $(Assert.less(t0.params.get(0n).value.unwrap('float').subtract(1.9).abs(), East.value(1e-12)));
        $(Assert.less(t0.params.get(1n).value.unwrap('float').subtract(3.1).abs(), East.value(1e-12)));
        $(Assert.less(t0.score.subtract(0.02).abs(), East.value(1e-9)));
    });

    test("optimize with log_uniform parameter finds optimum across orders of magnitude", $ => {
        // Target lr = 1e-3 in [1e-5, 1e-1]; minimize (log10(lr) - (-3))^2
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const lr = $.let(params.get(0n).value.unwrap('float'));
                const diff = $.let(lr.log().divide(East.value(10.0).log()).add(3.0));
                return $.return(diff.multiply(diff));
            }
        );

        const search_space = $.let([
            {
                name: "lr",
                kind: variant("log_uniform", null),
                low: some(1e-5),
                high: some(1e-1),
                choices: none,
            },
        ], ArrayType(ParamSpaceType));

        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 40n,
            random_state: some(42n),
            pruner: none,
            initial_params: none,
        });

        const result = $.let(Optuna.optimize(search_space, objective, config));
        const best_lr = $.let(result.best_params.get(0n).value.unwrap('float'));
        $(Assert.greater(best_lr, East.value(1e-5)));
        $(Assert.less(best_lr, East.value(1e-1)));
        $(Assert.less(result.best_score, East.value(0.05)));
    });

    test("optimize mixed int, float, log_uniform, bool and string categorical search space", $ => {
        // Minimize (x - 1.5)^2 + (n - 4)^2 + (log10(lr) + 2)^2 + (flag ? 0 : 2) + (mode == "fast" ? 0 : 3)
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const x = $.let(params.get(0n).value.unwrap('float'));
                const n = $.let(params.get(1n).value.unwrap('int').toFloat());
                const lr = $.let(params.get(2n).value.unwrap('float'));
                const flag = $.let(params.get(3n).value.unwrap('bool'));
                const mode = $.let(params.get(4n).value.unwrap('string'));

                const dx = $.let(x.subtract(1.5));
                const dn = $.let(n.subtract(4.0));
                const dlr = $.let(lr.log().divide(East.value(10.0).log()).add(2.0));
                const flagPen = $.let(2.0);
                $.if(flag, $ => $.assign(flagPen, 0.0));
                const modePen = $.let(3.0);
                $.if(East.equal(mode, "fast"), $ => $.assign(modePen, 0.0));
                return $.return(
                    dx.multiply(dx)
                        .add(dn.multiply(dn))
                        .add(dlr.multiply(dlr))
                        .add(flagPen)
                        .add(modePen)
                );
            }
        );

        const search_space = $.let([
            { name: "x", kind: variant("float", null), low: some(0.0), high: some(3.0), choices: none },
            { name: "n", kind: variant("int", null), low: some(1.0), high: some(8.0), choices: none },
            { name: "lr", kind: variant("log_uniform", null), low: some(1e-4), high: some(1.0), choices: none },
            {
                name: "flag",
                kind: variant("categorical", null),
                low: none,
                high: none,
                choices: some([variant("bool", true), variant("bool", false)]),
            },
            {
                name: "mode",
                kind: variant("categorical", null),
                low: none,
                high: none,
                choices: some([variant("string", "fast"), variant("string", "slow")]),
            },
        ], ArrayType(ParamSpaceType));

        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 60n,
            random_state: some(7n),
            pruner: some(variant("median", null)),
            initial_params: none,
        });

        const result = $.let(Optuna.optimize(search_space, objective, config));
        $(Assert.equal(result.trials.length(), 60n));
        $(Assert.equal(result.best_params.length(), 5n));
        $(Assert.less(result.best_score, East.value(1.5)));
        $(Assert.equal(result.best_params.get(3n).value.unwrap('bool'), true));
        $(Assert.equal(result.best_params.get(4n).value.unwrap('string'), "fast"));
    });

    test("optimize is reproducible with fixed random_state", $ => {
        const objective = East.function(
            [ArrayType(NamedParamType)],
            FloatType,
            ($, params) => {
                const x = $.let(params.get(0n).value.unwrap('float'));
                const y = $.let(params.get(1n).value.unwrap('float'));
                const dx = $.let(x.subtract(1.2));
                const dy = $.let(y.add(0.8));
                return $.return(dx.multiply(dx).add(dy.multiply(dy)));
            }
        );
        const search_space = $.let([
            { name: "x", kind: variant("float", null), low: some(-2.0), high: some(2.0), choices: none },
            { name: "y", kind: variant("float", null), low: some(-2.0), high: some(2.0), choices: none },
        ], ArrayType(ParamSpaceType));
        const config = $.let({
            direction: some(variant("minimize", null)),
            n_trials: 25n,
            random_state: some(99n),
            pruner: none,
            initial_params: none,
        });

        const r1 = $.let(Optuna.optimize(search_space, objective, config));
        const r2 = $.let(Optuna.optimize(search_space, objective, config));
        $(Assert.equal(r1.best_score, r2.best_score));
        $(Assert.equal(
            r1.best_params.get(0n).value.unwrap('float'),
            r2.best_params.get(0n).value.unwrap('float')
        ));
        $(Assert.equal(
            r1.best_params.get(1n).value.unwrap('float'),
            r2.best_params.get(1n).value.unwrap('float')
        ));
    });

    test("hardened: 5D narrow-basin TPE outperforms uniform random search", $ => {
        // Global minimum at c = [2.3, -1.7, 3.1, -2.8, 0.9] in [-5, 5]^5.
        // Volume of {sum (x_i - c_i)^2 <= 1.5} / 10^5 is ~1.4e-4 (uniform random over 100 trials has ~1% pass chance).
        const centers = [2.3, -1.7, 3.1, -2.8, 0.9];
        const objective = East.function([ArrayType(NamedParamType)], FloatType, ($, params) => {
            const sum = $.let(0.0);
            centers.forEach((c, i) => {
                const d = $.let(params.get(BigInt(i)).value.unwrap("float").subtract(c));
                $.assign(sum, sum.add(d.multiply(d)));
            });
            return $.return(sum);
        });
        const space = $.let(centers.map((_, i) => ({
            name: `x${i}`,
            kind: variant("float" as const, null),
            low: some(-5.0),
            high: some(5.0),
            choices: none,
        })), ArrayType(ParamSpaceType));
        const res = $.let(Optuna.optimize(space, objective, {
            direction: some(variant("minimize", null)),
            n_trials: 160n,
            random_state: some(42n),
            pruner: some(variant("hyperband", null)),
            initial_params: none,
        }));
        $(Assert.equal(res.trials.length(), 160n));
        $(Assert.less(res.best_score, East.value(2.0)));
        centers.forEach((_, i) => {
            $(Assert.equal(res.best_params.get(BigInt(i)).name, `x${i}`));
        });
    });

    test("hardened: int/float categoricals, warm-start int/log_uniform/categorical, and error contracts", $ => {
        const objective = East.function([ArrayType(NamedParamType)], FloatType, ($, params) => {
            const k = $.let(params.get(0n).value.unwrap("int"));
            const scale = $.let(params.get(1n).value.unwrap("float"));
            const n = $.let(params.get(2n).value.unwrap("int").toFloat());
            const lr = $.let(params.get(3n).value.unwrap("float"));
            const dk = $.let(k.toFloat().subtract(16.0));
            const ds = $.let(scale.subtract(0.25));
            const dn = $.let(n.subtract(5.0));
            const dlr = $.let(lr.log().divide(East.value(10.0).log()).add(2.0));
            return $.return(dk.multiply(dk).add(ds.multiply(ds).multiply(10.0)).add(dn.multiply(dn)).add(dlr.multiply(dlr)));
        });
        const space = $.let([
            {
                name: "k_cat",
                kind: variant("categorical", null),
                low: none,
                high: none,
                choices: some([variant("int", 8n), variant("int", 16n), variant("int", 32n)]),
            },
            {
                name: "s_cat",
                kind: variant("categorical", null),
                low: none,
                high: none,
                choices: some([variant("float", 0.1), variant("float", 0.25), variant("float", 0.5)]),
            },
            { name: "n", kind: variant("int", null), low: some(1.0), high: some(10.0), choices: none },
            { name: "lr", kind: variant("log_uniform", null), low: some(1e-4), high: some(1.0), choices: none },
        ], ArrayType(ParamSpaceType));
        const init = $.let([
            { name: "k_cat", value: variant("int", 16n) },
            { name: "s_cat", value: variant("float", 0.25) },
            { name: "n", value: variant("int", 5n) },
            { name: "lr", value: variant("float", 0.01) },
        ], ArrayType(NamedParamType));

        const res = $.let(Optuna.optimize(space, objective, {
            direction: some(variant("minimize", null)),
            n_trials: 12n,
            random_state: some(7n),
            pruner: some(variant("none", null)),
            initial_params: some(init),
        }));
        $(Assert.less(res.best_score, East.value(1e-9)));
        $(Assert.equal(res.best_params.get(0n).name, "k_cat"));
        $(Assert.equal(res.best_params.get(0n).value.unwrap("int"), 16n));
        $(Assert.equal(res.best_params.get(1n).name, "s_cat"));
        $(Assert.less(res.best_params.get(1n).value.unwrap("float").subtract(0.25).abs(), East.value(1e-12)));
        $(Assert.equal(res.best_params.get(2n).name, "n"));
        $(Assert.equal(res.best_params.get(2n).value.unwrap("int"), 5n));
        $(Assert.equal(res.best_params.get(3n).name, "lr"));

        // Error: out-of-range initial_params rejected on both runners
        const badInit = $.let([{ name: "n", value: variant("int", 99n) }], ArrayType(NamedParamType));
        $(Assert.throws(Optuna.optimize(space, objective, {
            direction: some(variant("minimize", null)),
            n_trials: 5n,
            random_state: some(1n),
            pruner: none,
            initial_params: some(badInit),
        }), /initial_params|outside|range/i));

        // Error: categorical without choices
        const noChoices = $.let([
            { name: "c", kind: variant("categorical", null), low: none, high: none, choices: none },
        ], ArrayType(ParamSpaceType));
        $(Assert.throws(Optuna.optimize(noChoices, objective, {
            direction: none,
            n_trials: 2n,
            random_state: some(1n),
            pruner: none,
            initial_params: none,
        }), /choices/i));

        // Error: low > high
        const badBounds = $.let([
            { name: "x", kind: variant("float", null), low: some(5.0), high: some(1.0), choices: none },
        ], ArrayType(ParamSpaceType));
        $(Assert.throws(Optuna.optimize(badBounds, objective, {
            direction: none,
            n_trials: 2n,
            random_state: some(1n),
            pruner: none,
            initial_params: none,
        }), /low|high|bound/i));

        // Error: objective closure throw propagates
        const boom = East.function([ArrayType(NamedParamType)], FloatType, ($, _p) => {
            $(Assert.fail("optuna_obj_boom"));
            return $.return(0.0);
        });
        $(Assert.throws(Optuna.optimize(space, boom, {
            direction: none,
            n_trials: 3n,
            random_state: some(1n),
            pruner: none,
            initial_params: none,
        }), /optuna_obj_boom/));
    });
}, { exportOnly: true });
