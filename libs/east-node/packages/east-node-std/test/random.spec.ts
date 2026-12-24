/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { East, ArrayType, FloatType, IntegerType } from "@elaraai/east";
import { describeEast, Assert, Random, resetToCryptoRNG, NodePlatform, XorShift128RNG } from "@elaraai/east-node-std";
import * as ex from "./random.examples.js";
import * as ref from "./random.reference.generated.js";

// Reset RNG before each test to avoid test pollution
beforeEach(() => {
    resetToCryptoRNG();
});

// Direct unit tests for XorShift128 RNG
describe("XorShift128 RNG", () => {
    test("produces values in [0, 1)", () => {
        const rng = new XorShift128RNG(12345);
        for (let i = 0; i < 100; i++) {
            const value = rng.next();
            assert.ok(value >= 0 && value < 1, `Value ${value} not in [0, 1)`);
        }
    });

    test("same seed produces same sequence", () => {
        const rng1 = new XorShift128RNG(42);
        const rng2 = new XorShift128RNG(42);

        const seq1 = Array.from({ length: 10 }, () => rng1.next());
        const seq2 = Array.from({ length: 10 }, () => rng2.next());

        assert.deepEqual(seq1, seq2);
    });

    test("different seeds produce different sequences", () => {
        const rng1 = new XorShift128RNG(42);
        const rng2 = new XorShift128RNG(123);

        const seq1 = Array.from({ length: 10 }, () => rng1.next());
        const seq2 = Array.from({ length: 10 }, () => rng2.next());

        assert.notDeepEqual(seq1, seq2);
    });

    test("re-seeding produces reproducible sequence", () => {
        const rng = new XorShift128RNG(42);
        const seq1 = Array.from({ length: 10 }, () => rng.next());

        rng.seed(42);
        const seq2 = Array.from({ length: 10 }, () => rng.next());

        assert.deepEqual(seq1, seq2);
    });

    test("clone creates independent copy", () => {
        const rng1 = new XorShift128RNG(42);
        rng1.next(); // Advance state
        rng1.next();

        const rng2 = rng1.clone() as XorShift128RNG;

        // Both should produce same values from here
        const seq1 = Array.from({ length: 5 }, () => rng1.next());
        const seq2 = Array.from({ length: 5 }, () => rng2.next());

        assert.deepEqual(seq1, seq2);
    });

    test("string seed works", () => {
        const rng1 = new XorShift128RNG();
        rng1.seed("my-simulation-seed");
        const seq1 = Array.from({ length: 10 }, () => rng1.next());

        const rng2 = new XorShift128RNG();
        rng2.seed("my-simulation-seed");
        const seq2 = Array.from({ length: 10 }, () => rng2.next());

        assert.deepEqual(seq1, seq2);
    });
});

// Platform function tests
describeEast("Random platform functions", (test) => {
    Assert.examples(test, { randomUniform: ex.randomUniform, randomNormal: ex.randomNormal, randomRange: ex.randomRange, randomExponential: ex.randomExponential, randomWeibull: ex.randomWeibull, randomBernoulli: ex.randomBernoulli, randomBinomial: ex.randomBinomial, randomGeometric: ex.randomGeometric, randomPoisson: ex.randomPoisson, randomPareto: ex.randomPareto, randomLogNormal: ex.randomLogNormal, randomIrwinHall: ex.randomIrwinHall, randomBates: ex.randomBates, randomSeed: ex.randomSeed });

    test("uniform returns number in [0, 1)", $ => {
        const value = $.let(Random.uniform());
        $(Assert.greaterEqual(value, 0.0));
        $(Assert.less(value, 1.0));
    });

    test("normal returns a number", $ => {
        const value = $.let(Random.normal());
        // Normal distribution is unbounded, just verify it returns a number
        // We can't easily test range without statistical analysis
        $(Assert.notEqual(value, value.add(1.0)));  // Sanity check: x != x+1
    });

    test("range returns integer in [min, max]", $ => {
        const value = $.let(Random.range(1n, 6n));
        $(Assert.greaterEqual(value, 1n));
        $(Assert.lessEqual(value, 6n));
    });

    test("range throws when min > max", $ => {
        $(Assert.throws(Random.range(10n, 5n), /Invalid range/));
    });

    test("exponential returns positive number", $ => {
        const value = $.let(Random.exponential(1.0));
        $(Assert.greater(value, 0.0));
    });

    test("exponential with custom lambda", $ => {
        const value = $.let(Random.exponential(0.5));
        $(Assert.greater(value, 0.0));
    });

    test("weibull returns positive number", $ => {
        const value = $.let(Random.weibull(2.0));
        $(Assert.greater(value, 0.0));
    });

    test("weibull with shape=1 (exponential)", $ => {
        const value = $.let(Random.weibull(1.0));
        $(Assert.greater(value, 0.0));
    });

    test("bernoulli returns 0 or 1", $ => {
        const value = $.let(Random.bernoulli(0.5));
        $(Assert.greaterEqual(value, 0n));
        $(Assert.lessEqual(value, 1n));
    });

    test("bernoulli with p=0.1", $ => {
        const value = $.let(Random.bernoulli(0.1));
        $(Assert.greaterEqual(value, 0n));
        $(Assert.lessEqual(value, 1n));
    });

    test("binomial returns integer in [0, n]", $ => {
        const value = $.let(Random.binomial(10n, 0.5));
        $(Assert.greaterEqual(value, 0n));
        $(Assert.lessEqual(value, 10n));
    });

    test("binomial with n=1 (bernoulli)", $ => {
        const value = $.let(Random.binomial(1n, 0.5));
        $(Assert.greaterEqual(value, 0n));
        $(Assert.lessEqual(value, 1n));
    });

    test("geometric returns positive integer", $ => {
        const value = $.let(Random.geometric(0.5));
        $(Assert.greaterEqual(value, 1n));
    });

    test("geometric with small p", $ => {
        const value = $.let(Random.geometric(0.1));
        $(Assert.greaterEqual(value, 1n));
    });

    test("poisson returns non-negative integer", $ => {
        const value = $.let(Random.poisson(3.0));
        $(Assert.greaterEqual(value, 0n));
    });

    test("poisson with lambda=1", $ => {
        const value = $.let(Random.poisson(1.0));
        $(Assert.greaterEqual(value, 0n));
    });

    test("pareto returns number >= 1", $ => {
        const value = $.let(Random.pareto(2.0));
        $(Assert.greaterEqual(value, 1.0));
    });

    test("pareto with alpha=1.16 (80/20)", $ => {
        const value = $.let(Random.pareto(1.16));
        $(Assert.greaterEqual(value, 1.0));
    });

    test("logNormal returns positive number", $ => {
        const value = $.let(Random.logNormal(0.0, 1.0));
        $(Assert.greater(value, 0.0));
    });

    test("logNormal with custom mu and sigma", $ => {
        const value = $.let(Random.logNormal(1.0, 0.5));
        $(Assert.greater(value, 0.0));
    });

    test("irwinHall returns number in [0, n]", $ => {
        const value = $.let(Random.irwinHall(12n));
        $(Assert.greaterEqual(value, 0.0));
        $(Assert.lessEqual(value, 12.0));
    });

    test("irwinHall with n=1", $ => {
        const value = $.let(Random.irwinHall(1n));
        $(Assert.greaterEqual(value, 0.0));
        $(Assert.lessEqual(value, 1.0));
    });

    test("bates returns number in [0, 1]", $ => {
        const value = $.let(Random.bates(12n));
        $(Assert.greaterEqual(value, 0.0));
        $(Assert.lessEqual(value, 1.0));
    });

    test("bates with n=1 (uniform)", $ => {
        const value = $.let(Random.bates(1n));
        $(Assert.greaterEqual(value, 0.0));
        $(Assert.lessEqual(value, 1.0));
    });

    test("seed enables reproducible uniform values", $ => {
        // Seed, generate value, reseed with same, generate again - should match
        $(Random.seed(42n));
        const v1 = $.let(Random.uniform());
        $(Random.seed(42n));
        const v2 = $.let(Random.uniform());
        $(Assert.equal(v1, v2));
    });

    test("seed enables reproducible range values", $ => {
        $(Random.seed(12345n));
        const v1 = $.let(Random.range(1n, 100n));
        $(Random.seed(12345n));
        const v2 = $.let(Random.range(1n, 100n));
        $(Assert.equal(v1, v2));
    });

    test("different seeds produce different values", $ => {
        $(Random.seed(42n));
        const v1 = $.let(Random.uniform());
        $(Random.seed(999n));
        const v2 = $.let(Random.uniform());
        $(Assert.notEqual(v1, v2));
    });

    // The seeded streams, pinned: the first 1,000 values of each after
    // random_seed(s), as random.reference.generated.ts holds them (written by
    // scripts/make_random_reference.mjs from this package's generator). Every
    // runtime's std package replays this suite, so a seeded program draws the
    // same stream wherever it runs — XorShift128+ seeded by SplitMix64, the
    // top 53 bits as a float, the polar method's first draw as a normal.
    test("a seeded stream of uniforms is the same on every runtime", $ => {
        $(Random.seed(42n));
        const xs = $.let(East.value([], ArrayType(FloatType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.uniform()));
        });
        $(Assert.equal(xs, ref.uniform42));
    });

    test("a seeded stream of ranges is the same on every runtime", $ => {
        $(Random.seed(12345n));
        const xs = $.let(East.value([], ArrayType(IntegerType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.range(1n, 1000000n)));
        });
        $(Assert.equal(xs, ref.range12345));
    });

    test("a seeded stream of normals is the same on every runtime", $ => {
        $(Random.seed(7n));
        const xs = $.let(East.value([], ArrayType(FloatType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.normal()));
        });
        $(Assert.equal(xs, ref.normal7));
    });

    test("a seeded stream of log-normals is the same on every runtime, to the host's exponential", $ => {
        // exp(mu + sigma · normal) over the shared normal stream: the normal is the same bits
        // everywhere (a runtime drawing its own, with the host's logarithm, would part from the
        // others in a few draws per thousand); the exponential is the host's, which rounds a
        // draw in ten the other way by one unit in the last place
        $(Random.seed(11n));
        const xs = $.let(East.value([], ArrayType(FloatType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.logNormal(0.5, 0.25)));
        });
        const want = $.let(East.Vector.fromArray(ref.logNormal11));
        const got = $.let(East.Vector.fromArray(xs));
        $(Assert.lessEqual(got.map(($, x, i) => x.subtract(want.get(i)).abs().divide(want.get(i))).max(), 4.5e-16));
    });

    test("a seeded stream of exponentials is the same on every runtime, to the host's logarithm", $ => {
        // Node takes this logarithm from Math.log, which V8's arm64 build rounds the other way
        // by one unit in the last place for a draw in a hundred
        $(Random.seed(13n));
        const xs = $.let(East.value([], ArrayType(FloatType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.exponential(1.5)));
        });
        const want = $.let(East.Vector.fromArray(ref.exponential13));
        const got = $.let(East.Vector.fromArray(xs));
        $(Assert.lessEqual(got.map(($, x, i) => x.subtract(want.get(i)).abs().divide(want.get(i))).max(), 4.5e-16));
    });

    test("a seeded stream of Bernoulli trials is the same on every runtime", $ => {
        $(Random.seed(17n));
        const xs = $.let(East.value([], ArrayType(IntegerType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.bernoulli(0.3)));
        });
        $(Assert.equal(xs, ref.bernoulli17));
    });

    test("a seeded stream of geometric counts is the same on every runtime", $ => {
        $(Random.seed(19n));
        const xs = $.let(East.value([], ArrayType(IntegerType)));
        $.for(East.Array.range(0n, 1000n), ($) => {
            $(xs.pushLast(Random.geometric(0.2)));
        });
        $(Assert.equal(xs, ref.geometric19));
    });

    // The draw has one way below a rate of 10 and another from there on
    for (const { seed, rate, want } of [
        { seed: 23n, rate: 4.0, want: ref.poisson23 },
        { seed: 29n, rate: 12.0, want: ref.poisson29 },
        { seed: 31n, rate: 800.0, want: ref.poisson31 },
    ]) {
        test(`a seeded stream of Poisson counts at a rate of ${rate} is the same on every runtime`, $ => {
            $(Random.seed(seed));
            const xs = $.let(East.value([], ArrayType(IntegerType)));
            $.for(East.Array.range(0n, 1000n), ($) => {
                $(xs.pushLast(Random.poisson(rate)));
            });
            $(Assert.equal(xs, want));
        });
    }

    // A Poisson count's mean and variance are both its rate. Within five standard errors of
    // 20,000 draws: a normal draw cut to a whole number is half a count low, ten of them at 50.
    const draws = 20000;
    for (const { rate, meanWithin, varianceWithin } of [4.0, 50.0, 800.0].map((rate) => ({
        rate,
        meanWithin: 5 * Math.sqrt(rate / draws),
        varianceWithin: 5 * Math.sqrt((rate + 2 * rate * rate) / draws),
    }))) {
        test(`Poisson counts at a rate of ${rate} have that mean and that variance`, $ => {
            $(Random.seed(1n));
            const sum = $.let(0.0);
            const squares = $.let(0.0);
            $.for(East.Array.range(0n, BigInt(draws)), ($) => {
                const off = $.let(Random.poisson(rate).toFloat().subtract(rate));
                $.assign(sum, sum.add(off));
                $.assign(squares, squares.add(off.multiply(off)));
            });
            $(Assert.less(sum.divide(draws).abs(), meanWithin));
            $(Assert.less(squares.divide(draws).subtract(rate).abs(), varianceWithin));
        });
    }

    test("an argument no distribution has is refused", $ => {
        $(Assert.throws(Random.exponential(0.0)));
        $(Assert.throws(Random.exponential(-1.0)));
        $(Assert.throws(Random.bernoulli(-0.1)));
        $(Assert.throws(Random.bernoulli(1.1)));
        $(Assert.throws(Random.binomial(-1n, 0.3)));
        $(Assert.throws(Random.binomial(5n, 1.1)));
        $(Assert.throws(Random.geometric(0.0)));
        $(Assert.throws(Random.geometric(1.0)));
        $(Assert.throws(Random.poisson(0.0)));
        $(Assert.throws(Random.poisson(-1.0)));
        $(Assert.throws(Random.pareto(-1.0)));
        $(Assert.throws(Random.irwinHall(-1n)));
        $(Assert.throws(Random.bates(0n)));
    });
}, { platformFns: NodePlatform });
