/*
 * Random number generation platform functions for East.
 *
 * Provides random number generation for East programs running in C.
 * Supports both /dev/urandom-backed random (default) and seedable PRNG
 * (XorShift128+) for reproducible simulations. When the system random number
 * generator cannot be read, the call fails, as the Node platform's does: a
 * draw is never made up.
 *
 * Every distribution draws as east-node-std's does (src/random/distributions):
 * the same algorithm over the same uniforms in the same order, so one seed
 * gives one sequence on every runtime. An argument no distribution has is
 * refused, in the Node platform's words.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/values.h>
#include <east/eval_result.h>
#include <east/compat.h>
#include <math.h>
#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>

/* ========================================================================
 * XorShift128+ PRNG State
 * ======================================================================== */

typedef struct {
    uint64_t state0;
    uint64_t state1;
    bool seeded; /* true if explicitly seeded (use PRNG), false = use urandom */
} RNGState;

static RNGState rng_global = {0, 0, false};

/* ========================================================================
 * The logarithm the distributions use
 *
 * fdlibm's log (e_log.c; "Developed at SunSoft, a Sun Microsystems, Inc.
 * business. Permission to use, copy, modify, and distribute this software is
 * freely granted, provided that this notice is preserved."), the algorithm
 * behind V8's Math.log, so east-node-std's draws. Every draw takes its
 * logarithm from this, not the host's libm — which rounds a few inputs in a
 * thousand differently from one host or runtime to the next — so a seeded
 * program draws the same numbers on every runtime and host. east-py-std
 * carries the same algorithm in python.
 * ======================================================================== */

static double fdlibm_log(double x)
{
    static const double ln2_hi = 6.93147180369123816490e-01;
    static const double ln2_lo = 1.90821492927058770002e-10;
    static const double two54 = 1.80143985094819840000e+16;
    static const double Lg1 = 6.666666666666735130e-01;
    static const double Lg2 = 3.999999999940941908e-01;
    static const double Lg3 = 2.857142874366239149e-01;
    static const double Lg4 = 2.222219843214978396e-01;
    static const double Lg5 = 1.818357216161805012e-01;
    static const double Lg6 = 1.531383769920937332e-01;
    static const double Lg7 = 1.479819860511658591e-01;
    double hfsq, f, s, z, R, w, t1, t2, dk;
    int32_t k, hx, i, j;
    uint32_t lx;
    uint64_t bits;

    memcpy(&bits, &x, sizeof bits);
    hx = (int32_t)(bits >> 32);
    lx = (uint32_t)bits;
    k = 0;
    if (hx < 0x00100000) {                                   /* x < 2**-1022 */
        if (((hx & 0x7fffffff) | lx) == 0) return -INFINITY; /* log(+-0) = -inf */
        if (hx < 0) return NAN;                              /* log(-#) = NaN */
        k -= 54;
        x *= two54; /* subnormal: scale up */
        memcpy(&bits, &x, sizeof bits);
        hx = (int32_t)(bits >> 32);
    }
    if (hx >= 0x7ff00000) return x + x;
    k += (hx >> 20) - 1023;
    hx &= 0x000fffff;
    i = (hx + 0x95f64) & 0x100000;
    /* normalize x or x/2: the high word becomes hx | (i ^ 0x3ff00000) */
    bits = ((uint64_t)(uint32_t)(hx | (i ^ 0x3ff00000)) << 32) | (bits & 0xffffffffULL);
    memcpy(&x, &bits, sizeof x);
    k += (i >> 20);
    f = x - 1.0;
    if ((0x000fffff & (2 + hx)) < 3) { /* -2**-20 <= f < 2**-20 */
        if (f == 0.0) {
            if (k == 0) return 0.0;
            dk = (double)k;
            return dk * ln2_hi + dk * ln2_lo;
        }
        R = f * f * (0.5 - 0.33333333333333333 * f);
        if (k == 0) return f - R;
        dk = (double)k;
        return dk * ln2_hi - ((R - dk * ln2_lo) - f);
    }
    s = f / (2.0 + f);
    dk = (double)k;
    z = s * s;
    i = hx - 0x6147a;
    w = z * z;
    j = 0x6b851 - hx;
    t1 = w * (Lg2 + w * (Lg4 + w * Lg6));
    t2 = z * (Lg1 + w * (Lg3 + w * (Lg5 + w * Lg7)));
    i |= j;
    R = t2 + t1;
    if (i > 0) {
        hfsq = 0.5 * f * f;
        if (k == 0) return f - (hfsq - s * (hfsq + R));
        return dk * ln2_hi - ((hfsq - (s * (hfsq + R) + dk * ln2_lo)) - f);
    }
    if (k == 0) return f - s * (f - R);
    return dk * ln2_hi - ((s * (f - R) - dk * ln2_lo) - f);
}

/* SplitMix64 for state initialization from seed */
static uint64_t splitmix64(uint64_t x)
{
    x += 0x9E3779B97F4A7C15ULL;
    x = (x ^ (x >> 30)) * 0xBF58476D1CE4E5B9ULL;
    x = (x ^ (x >> 27)) * 0x94D049BB133111EBULL;
    return x ^ (x >> 31);
}

static void rng_seed(RNGState *rng, uint64_t seed)
{
    rng->state0 = splitmix64(seed);
    rng->state1 = splitmix64(rng->state0);
    if (rng->state0 == 0 && rng->state1 == 0) {
        rng->state0 = 1;
    }
    rng->seeded = true;
}

static double rng_next_xorshift(RNGState *rng)
{
    uint64_t s1 = rng->state0;
    uint64_t s0 = rng->state1;
    uint64_t result = s0 + s1;

    rng->state0 = s0;
    s1 ^= s1 << 23;
    rng->state1 = s1 ^ s0 ^ (s1 >> 17) ^ (s0 >> 26);

    /* Convert to [0, 1) using upper 53 bits */
    uint64_t upper53 = (result >> 11) & ((1ULL << 53) - 1);
    return (double)upper53 / (double)(1ULL << 53);
}

/* A draw in [0, 1) into *out. False when the system random number generator
 * cannot be read: there is then no draw. */
static bool rng_next(double *out)
{
    if (rng_global.seeded) {
        *out = rng_next_xorshift(&rng_global);
        return true;
    }
    uint64_t val;
    if (east_random_bytes(&val, sizeof(val)) != 0) return false;
    /* Use upper 53 bits for [0, 1) */
    uint64_t upper53 = (val >> 11) & ((1ULL << 53) - 1);
    *out = (double)upper53 / (double)(1ULL << 53);
    return true;
}

/* The failure of a draw for `what` ("uniform", "Poisson", ...). */
static EvalResult rng_failed(const char *what)
{
    return east_std_errorf("Random %s generation failed: the system random number generator "
                           "cannot be read",
                           what);
}

/* A standard normal draw into *z: the first of the Marsaglia polar method's
 * accepted pair. False when a draw cannot be made. */
static bool normal_draw(double *z)
{
    double u, v, s;
    do {
        if (!rng_next(&u) || !rng_next(&v)) return false;
        u = 2.0 * u - 1.0;
        v = 2.0 * v - 1.0;
        s = u * u + v * v;
    } while (s <= 0.0 || s >= 1.0);
    *z = u * sqrt(-2.0 * fdlibm_log(s) / s);
    return true;
}

/* The refusal of an argument: "Random <what> generation failed: Expected
 * <wanted>, got <x>". */
static EvalResult refuse_float(const char *what, const char *wanted, double x)
{
    char text[32];
    east_fmt_double(text, sizeof text, x);
    return east_std_errorf("Random %s generation failed: Expected %s, got %s", what, wanted, text);
}

static EvalResult refuse_integer(const char *what, const char *wanted, int64_t x)
{
    return east_std_errorf("Random %s generation failed: Expected %s, got %lld", what, wanted,
                           (long long)x);
}

/* Whether the double `x` is an integer an Integer holds: finite and within
 * [-2^63, 2^63). Converting any other double to int64_t is undefined. */
static bool fits_integer(double x)
{
    return x >= -9223372036854775808.0 && x < 9223372036854775808.0;
}

/* A draw that came out as no Integer, refused as Node refuses a number it
 * cannot make a BigInt of. */
static EvalResult not_an_integer(const char *what, double x)
{
    char text[32];
    east_fmt_double(text, sizeof text, x);
    return east_std_errorf("Random %s generation failed: the number %s cannot be converted to an "
                           "Integer",
                           what, text);
}

/* ========================================================================
 * Platform Functions
 * ======================================================================== */

static EvalResult random_seed(EastValue **args, size_t num_args, EastType **input_types,
                              size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t seed = args[0]->data.integer;
    rng_seed(&rng_global, (uint64_t)seed);
    return eval_ok(east_null());
}

static EvalResult random_uniform(EastValue **args, size_t num_args, EastType **input_types,
                                 size_t num_input_types, EastType *output_type)
{
    (void)args;
    (void)num_args;
    double u;
    if (!rng_next(&u)) return rng_failed("uniform");
    return east_std_ok(east_float(u));
}

static EvalResult random_normal(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)args;
    (void)num_args;
    double z;
    if (!normal_draw(&z)) return rng_failed("normal");
    return east_std_ok(east_float(z));
}

static EvalResult random_range(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t min_val = args[0]->data.integer;
    int64_t max_val = args[1]->data.integer;

    if (min_val > max_val) {
        return east_std_errorf("Invalid range: min (%lld) > max (%lld)", (long long)min_val,
                               (long long)max_val);
    }

    /* The span counted without overflow: max - min + 1 of the full Integer
     * range is 2^64, which wraps to 0 here and is taken as 2^64. */
    uint64_t span = (uint64_t)max_val - (uint64_t)min_val + 1u;
    double u;
    if (!rng_next(&u)) return rng_failed("range");
    double scaled = u * (span == 0 ? 18446744073709551616.0 : (double)span);
    uint64_t offset = scaled < 18446744073709551616.0 ? (uint64_t)scaled : UINT64_MAX;
    /* (double)span can round up past span: hold the offset within it. */
    if (span != 0 && offset >= span) offset = span - 1u;
    uint64_t result = (uint64_t)min_val + offset; /* in [min, max]: wraps back into range */
    int64_t value;
    memcpy(&value, &result, sizeof value);
    return east_std_ok(east_integer(value));
}

static EvalResult random_exponential(EastValue **args, size_t num_args, EastType **input_types,
                                     size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double lambda = args[0]->data.float64;
    if (lambda <= 0.0) return refuse_float("exponential", "lambda to be positive", lambda);
    double u;
    if (!rng_next(&u)) return rng_failed("exponential");
    return east_std_ok(east_float(-fdlibm_log(1.0 - u) / lambda));
}

static EvalResult random_weibull(EastValue **args, size_t num_args, EastType **input_types,
                                 size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double shape = args[0]->data.float64;
    if (shape <= 0.0) return refuse_float("Weibull", "shape to be positive", shape);
    double u;
    if (!rng_next(&u)) return rng_failed("Weibull");
    return east_std_ok(east_float(pow(-fdlibm_log(1.0 - u), 1.0 / shape)));
}

static EvalResult random_pareto(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double alpha = args[0]->data.float64;
    if (alpha < 0.0) return refuse_float("Pareto", "alpha to be non-negative", alpha);
    double u;
    if (!rng_next(&u)) return rng_failed("Pareto");
    return east_std_ok(east_float(1.0 / pow(1.0 - u, 1.0 / alpha)));
}

static EvalResult random_log_normal(EastValue **args, size_t num_args, EastType **input_types,
                                    size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double mu = args[0]->data.float64;
    double sigma = args[1]->data.float64;
    double z;
    if (!normal_draw(&z)) return rng_failed("log-normal");
    return east_std_ok(east_float(exp(mu + sigma * z)));
}

/* The sum of `n` uniforms into *sum. False when a draw cannot be made. */
static bool uniform_sum(int64_t n, double *sum)
{
    *sum = 0.0;
    for (int64_t i = 0; i < n; i++) {
        double u;
        if (!rng_next(&u)) return false;
        *sum += u;
    }
    return true;
}

static EvalResult random_irwin_hall(EastValue **args, size_t num_args, EastType **input_types,
                                    size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t n = args[0]->data.integer;
    if (n < 0) return refuse_integer("Irwin-Hall", "n to be a non-negative integer", n);
    double sum;
    if (!uniform_sum(n, &sum)) return rng_failed("Irwin-Hall");
    return east_std_ok(east_float(sum));
}

static EvalResult random_bates(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t n = args[0]->data.integer;
    if (n <= 0) return refuse_integer("Bates", "n to be a positive integer", n);
    double sum;
    if (!uniform_sum(n, &sum)) return rng_failed("Bates");
    return east_std_ok(east_float(sum / (double)n));
}

/* Whether `p` is a probability, the certain event and the impossible one
 * included; NaN is none. */
static bool is_probability(double p)
{
    return p >= 0.0 && p <= 1.0;
}

static EvalResult random_bernoulli(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double p = args[0]->data.float64;
    if (!is_probability(p)) return refuse_float("Bernoulli", "p to be in [0, 1]", p);
    double u;
    if (!rng_next(&u)) return rng_failed("Bernoulli");
    /* The draws of the top p of the range succeed. */
    return east_std_ok(east_integer(u + p >= 1.0 ? 1 : 0));
}

static EvalResult random_binomial(EastValue **args, size_t num_args, EastType **input_types,
                                  size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    int64_t n = args[0]->data.integer;
    double p = args[1]->data.float64;
    if (n < 0) return refuse_integer("binomial", "n to be a non-negative integer", n);
    if (!is_probability(p)) return refuse_float("binomial", "p to be in [0, 1]", p);
    int64_t count = 0;
    for (int64_t i = 0; i < n; i++) {
        double u;
        if (!rng_next(&u)) return rng_failed("binomial");
        if (u < p) count++;
    }
    return east_std_ok(east_integer(count));
}

static EvalResult random_geometric(EastValue **args, size_t num_args, EastType **input_types,
                                   size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double p = args[0]->data.float64;
    if (!(p > 0.0 && p < 1.0)) return refuse_float("geometric", "p to be in (0, 1)", p);
    double u;
    if (!rng_next(&u)) return rng_failed("geometric");
    /* A p so small that 1 - p rounds to 1 gives no finite count. */
    double trials = floor(1.0 + fdlibm_log(u) * (1.0 / fdlibm_log(1.0 - p)));
    if (!fits_integer(trials)) return not_an_integer("geometric", trials);
    return east_std_ok(east_integer((int64_t)trials));
}

/*
 * The Poisson draws are ported from the npm package `random`
 * (https://github.com/transitive-bullshit/random), as east-node-std's are:
 *
 * Copyright (c) 2018 Travis Fischer
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/* A Poisson count for a rate below 10, by inversion: the first count whose
 * cumulative probability reaches the draw. */
static bool poisson_by_inversion(double lambda, double *count)
{
    double u;
    if (!rng_next(&u)) return false;
    double p = exp(-lambda);
    double x = 0.0;
    while (u > p) {
        u -= p;
        x += 1.0;
        p = lambda * p / x;
    }
    *count = x;
    return true;
}

/* A Poisson count for a rate of 10 or more: Hoermann's transformed rejection
 * (PTRS, "The transformed rejection method for generating Poisson random
 * variables", 1993), its mean and variance the rate's own. */
static bool poisson_by_rejection(double lambda, double *count)
{
    static const double log_factorial[10] = {
        0.0,
        0.0,
        0.69314718055994529,
        1.791759469228055,
        3.1780538303479458,
        4.7874917427820458,
        6.5792512120101012,
        8.5251613610654147,
        10.604602902745251,
        12.801827480081469,
    };
    static const double log_sqrt_2pi = 0.91893853320467267;
    double smu = sqrt(lambda);
    double b = 0.931 + 2.53 * smu;
    double a = -0.059 + 0.02483 * b;
    double inv_alpha = 1.1239 + 1.1328 / (b - 3.4);
    double v_r = 0.9277 - 3.6224 / (b - 2.0);
    for (;;) {
        double u, v;
        if (!rng_next(&v)) return false;
        if (v <= 0.86 * v_r) {
            u = v / v_r - 0.43;
            *count = floor((2.0 * a / (0.5 - fabs(u)) + b) * u + lambda + 0.445);
            return true;
        }
        if (v >= v_r) {
            if (!rng_next(&u)) return false;
            u -= 0.5;
        } else {
            u = v / v_r - 0.93;
            u = (u < 0.0 ? -0.5 : 0.5) - u;
            if (!rng_next(&v)) return false;
            v *= v_r;
        }
        double us = 0.5 - fabs(u);
        if (us < 0.013 && v > us) continue;
        double k = floor((2.0 * a / us + b) * u + lambda + 0.445);
        v = v * inv_alpha / (a / (us * us) + b);
        bool taken = false;
        if (k >= 10.0) {
            double t = (k + 0.5) * fdlibm_log(lambda / k) - lambda - log_sqrt_2pi + k -
                       (1 / 12.0 - (1 / 360.0 - 1 / (1260.0 * k * k)) / (k * k)) / k;
            taken = fdlibm_log(v * smu) <= t;
        } else if (k >= 0.0) {
            taken = fdlibm_log(v) <= k * fdlibm_log(lambda) - lambda - log_factorial[(int)k];
        }
        if (taken) {
            *count = k;
            return true;
        }
    }
}

static EvalResult random_poisson(EastValue **args, size_t num_args, EastType **input_types,
                                 size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    double lambda = args[0]->data.float64;
    /* NaN, which Node's never answers for, is refused with what is not positive. */
    if (!(lambda > 0.0)) return refuse_float("Poisson", "lambda to be positive", lambda);
    double count;
    if (!(lambda < 10.0 ? poisson_by_inversion(lambda, &count)
                        : poisson_by_rejection(lambda, &count)))
        return rng_failed("Poisson");
    if (!fits_integer(count)) return not_an_integer("Poisson", count);
    return east_std_ok(east_integer((int64_t)count));
}

void east_std_register_random(PlatformRegistry *reg)
{
    EastType *integer[] = {&east_integer_type};
    EastType *real[] = {&east_float_type};
    EastType *integers[] = {&east_integer_type, &east_integer_type};
    EastType *reals[] = {&east_float_type, &east_float_type};
    EastType *count_p[] = {&east_integer_type, &east_float_type};
    EastType *f = &east_float_type, *i = &east_integer_type;
    east_std_add(reg, "random_seed", random_seed, false, integer, 1, &east_null_type);
    east_std_add(reg, "random_uniform", random_uniform, false, NULL, 0, f);
    east_std_add(reg, "random_normal", random_normal, false, NULL, 0, f);
    east_std_add(reg, "random_range", random_range, false, integers, 2, i);
    east_std_add(reg, "random_exponential", random_exponential, false, real, 1, f);
    east_std_add(reg, "random_weibull", random_weibull, false, real, 1, f);
    east_std_add(reg, "random_pareto", random_pareto, false, real, 1, f);
    east_std_add(reg, "random_log_normal", random_log_normal, false, reals, 2, f);
    east_std_add(reg, "random_irwin_hall", random_irwin_hall, false, integer, 1, f);
    east_std_add(reg, "random_bates", random_bates, false, integer, 1, f);
    east_std_add(reg, "random_bernoulli", random_bernoulli, false, real, 1, i);
    east_std_add(reg, "random_binomial", random_binomial, false, count_p, 2, i);
    east_std_add(reg, "random_geometric", random_geometric, false, real, 1, i);
    east_std_add(reg, "random_poisson", random_poisson, false, real, 1, i);
}
