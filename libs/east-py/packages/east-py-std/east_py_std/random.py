#
# Copyright (c) 2025 Elara AI Pty Ltd
# Licensed under the Business Source License 1.1. See LICENSE.md for details.
#
"""Random number generation platform functions for East.

Provides random number generation for East programs running in Python.
Supports both cryptographically secure random (default) and seedable PRNG
for reproducible simulations. Every distribution draws as east-node-std's does:
the same algorithm over the same uniforms in the same order, so one seed gives
one sequence on every runtime.

The ``*_impl`` functions are plain Python callables taking and returning East
values - import them directly from a project's own ``@platform_function`` to
reuse the implementations without an IR round-trip.
"""

import math
import secrets
import struct
import time
from abc import ABC, abstractmethod
from collections.abc import Callable

from east.runtime.platform import platform_function, platform_functions
from east.types.types import FloatType, IntegerType, NullType


class RNG(ABC):
    """Abstract base class for random number generators."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Name of this RNG implementation."""
        pass

    @abstractmethod
    def next(self) -> float:
        """Generate a random float in [0.0, 1.0)."""
        pass

    @abstractmethod
    def seed(self, seed_value: int) -> None:
        """Seed the RNG for reproducible sequences."""
        pass


class CryptoRNG(RNG):
    """Cryptographically secure RNG using Python's secrets module.

    Uses OS-provided entropy source. Cannot be seeded.
    """

    @property
    def name(self) -> str:
        return "crypto"

    def next(self) -> float:
        """Generate a random float in [0.0, 1.0) using secrets.randbelow."""
        return secrets.randbelow(2**53) / (2**53)

    def seed(self, seed_value: int) -> None:
        """No-op: crypto RNG uses OS entropy source and cannot be seeded."""
        pass


class XorShift128RNG(RNG):
    """Seedable RNG using XorShift128+ algorithm.

    Fast, high-quality PRNG suitable for simulations.
    Period: 2^128 - 1

    Uses same algorithm as TypeScript implementation for cross-platform
    reproducibility with the same seed.
    """

    def __init__(self, seed_value: int | None = None):
        self._state0: int = 0
        self._state1: int = 0
        if seed_value is not None:
            self.seed(seed_value)
        else:
            # Default seed based on current time
            self.seed(int(time.time() * 1000))

    @property
    def name(self) -> str:
        return "xorshift128+"

    def next(self) -> float:
        """Generate a random float in [0.0, 1.0) using XorShift128+."""
        # XorShift128+ algorithm
        s1 = self._state0
        s0 = self._state1
        result = (s0 + s1) & 0xFFFFFFFFFFFFFFFF  # 64-bit wrap

        self._state0 = s0
        s1 ^= (s1 << 23) & 0xFFFFFFFFFFFFFFFF
        self._state1 = (s1 ^ s0 ^ (s1 >> 17) ^ (s0 >> 26)) & 0xFFFFFFFFFFFFFFFF

        # Convert to [0, 1) range using upper 53 bits
        upper53 = (result >> 11) & ((1 << 53) - 1)
        return upper53 / (2**53)

    def seed(self, seed_value: int) -> None:
        """Seed the RNG for reproducible sequences."""
        # Initialize state using splitmix64 for good initial state
        self._state0 = self._splitmix64(seed_value & 0xFFFFFFFFFFFFFFFF)
        self._state1 = self._splitmix64(self._state0)

        # Ensure state is never all zeros
        if self._state0 == 0 and self._state1 == 0:
            self._state0 = 1

    def _splitmix64(self, x: int) -> int:
        """SplitMix64 for state initialization."""
        x = (x + 0x9E3779B97F4A7C15) & 0xFFFFFFFFFFFFFFFF
        x = ((x ^ (x >> 30)) * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
        x = ((x ^ (x >> 27)) * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF
        return (x ^ (x >> 31)) & 0xFFFFFFFFFFFFFFFF


# Global RNG instance - starts with crypto for security
_global_rng: RNG = CryptoRNG()


def _get_rng() -> RNG:
    """Get the current global RNG instance."""
    return _global_rng


def _set_rng(rng: RNG) -> None:
    """Set the global RNG instance."""
    global _global_rng
    _global_rng = rng


def _reset_to_crypto() -> None:
    """Reset to cryptographic RNG (for testing)."""
    global _global_rng
    _global_rng = CryptoRNG()


@platform_function(name="random_uniform", inputs=[], output=FloatType)
def random_uniform() -> float:
    """Sample a uniform random float from ``[0.0, 1.0)``.

    Returns:
        ``Float`` (``float``) - uniformly distributed value in ``[0.0, 1.0)``.
    """
    return _get_rng().next()


_LN2_HI = 6.93147180369123816490e-01
_LN2_LO = 1.90821492927058770002e-10
_TWO54 = 1.80143985094819840000e+16
_LG = (
    6.666666666666735130e-01,
    3.999999999940941908e-01,
    2.857142874366239149e-01,
    2.222219843214978396e-01,
    1.818357216161805012e-01,
    1.531383769920937332e-01,
    1.479819860511658591e-01,
)


def _bits(x: float) -> int:
    return struct.unpack("<Q", struct.pack("<d", x))[0]


def _float(bits: int) -> float:
    return struct.unpack("<d", struct.pack("<Q", bits))[0]


def _fdlibm_log(x: float) -> float:
    """fdlibm's log (e_log.c; "Developed at SunSoft, a Sun Microsystems, Inc.
    business. Permission to use, copy, modify, and distribute this software is
    freely granted, provided that this notice is preserved."), the algorithm
    behind V8's Math.log, so east-node-std's draws. Every draw takes its
    logarithm from this, not the host's libm — which rounds a few inputs in a
    thousand differently from one host or runtime to the next — so a seeded
    program draws the same numbers on every runtime and host.
    east-c-std carries the same algorithm in C."""
    bits = _bits(x)
    hx = bits >> 32
    if hx >= 0x80000000:
        hx -= 1 << 32
    lx = bits & 0xFFFFFFFF
    k = 0
    if hx < 0x00100000:  # x < 2**-1022
        if ((hx & 0x7FFFFFFF) | lx) == 0:
            return -math.inf  # log(+-0) = -inf
        if hx < 0:
            return math.nan  # log(-#) = NaN
        k -= 54
        x *= _TWO54  # subnormal: scale up
        bits = _bits(x)
        hx = bits >> 32
    if hx >= 0x7FF00000:
        return x + x
    k += (hx >> 20) - 1023
    hx &= 0x000FFFFF
    i = (hx + 0x95F64) & 0x100000
    # normalize x or x/2: the high word becomes hx | (i ^ 0x3ff00000)
    x = _float(((hx | (i ^ 0x3FF00000)) << 32) | (bits & 0xFFFFFFFF))
    k += i >> 20
    f = x - 1.0
    if (0x000FFFFF & (2 + hx)) < 3:  # -2**-20 <= f < 2**-20
        if f == 0.0:
            if k == 0:
                return 0.0
            dk = float(k)
            return dk * _LN2_HI + dk * _LN2_LO
        r = f * f * (0.5 - 0.33333333333333333 * f)
        if k == 0:
            return f - r
        dk = float(k)
        return dk * _LN2_HI - ((r - dk * _LN2_LO) - f)
    s = f / (2.0 + f)
    dk = float(k)
    z = s * s
    i = hx - 0x6147A
    w = z * z
    j = 0x6B851 - hx
    lg1, lg2, lg3, lg4, lg5, lg6, lg7 = _LG
    t1 = w * (lg2 + w * (lg4 + w * lg6))
    t2 = z * (lg1 + w * (lg3 + w * (lg5 + w * lg7)))
    i |= j
    r = t2 + t1
    if i > 0:
        hfsq = 0.5 * f * f
        if k == 0:
            return f - (hfsq - s * (hfsq + r))
        return dk * _LN2_HI - ((hfsq - (s * (hfsq + r) + dk * _LN2_LO)) - f)
    if k == 0:
        return f - s * (f - r)
    return dk * _LN2_HI - ((s * (f - r) - dk * _LN2_LO) - f)


@platform_function(name="random_normal", inputs=[], output=FloatType)
def random_normal() -> float:
    """Sample a random float from the standard normal distribution N(0, 1).

    Uses the Marsaglia polar method (Box-Muller transform): the first draw of
    the pair, its logarithm the one every runtime computes alike
    (:func:`_fdlibm_log`), so a seeded program draws the same normals on
    every runtime.

    Returns:
        ``Float`` (``float``) - variate drawn from N(0, 1).
    """
    rng = _get_rng()
    # Marsaglia polar method
    while True:
        u = 2.0 * rng.next() - 1.0
        v = 2.0 * rng.next() - 1.0
        s = u * u + v * v
        if 0 < s < 1:
            return u * math.sqrt(-2.0 * _fdlibm_log(s) / s)


@platform_function(
    name="random_range", inputs=[IntegerType, IntegerType], output=IntegerType
)
def random_range(min_val: int, max_val: int) -> int:
    """Sample a uniformly distributed random integer from the closed interval ``[min, max]``.

    Args:
        min_val: ``Integer`` (``int``) - inclusive lower bound.
        max_val: ``Integer`` (``int``) - inclusive upper bound.

    Returns:
        ``Integer`` (``int``) - random integer in ``[min_val, max_val]``.

    Raises:
        ValueError: If ``min_val > max_val``.
    """
    if min_val > max_val:
        raise ValueError("Invalid range")
    range_size = max_val - min_val + 1
    return int(_get_rng().next() * range_size) + min_val


def _or_infinity(f: Callable[..., float], *args: float) -> float:
    """``f`` of ``args``, and Infinity where that is past what a Float holds: what
    it is on every other runtime, where python's ``math`` raises."""
    try:
        return f(*args)
    except OverflowError:
        return math.inf


@platform_function(name="random_exponential", inputs=[FloatType], output=FloatType)
def random_exponential(lambda_rate: float) -> float:
    """Sample a random float from an exponential distribution with rate lambda.

    Args:
        lambda_rate: ``Float`` (``float``) - rate parameter lambda; mean of
            the distribution is ``1 / lambda_rate``.

    Returns:
        ``Float`` (``float``) - non-negative variate drawn from
        Exponential(lambda).

    Raises:
        ValueError: If ``lambda_rate <= 0``.
    """
    if lambda_rate <= 0:
        raise ValueError(f"Lambda rate must be positive, got {lambda_rate}")
    u = _get_rng().next()
    # Avoid log(0) by using 1-u instead of u
    return -_fdlibm_log(1.0 - u) / lambda_rate


@platform_function(name="random_weibull", inputs=[FloatType], output=FloatType)
def random_weibull(shape_k: float) -> float:
    """Sample a random float from a Weibull distribution with scale 1.

    ``exp``, ``log``, ``pow``, ``sin``, ``cos`` and ``tan`` may differ in the
    last digits between runners, machines and releases, and so may Random's
    log-normal, Weibull and Pareto draws. Don't make a key of one.

    Args:
        shape_k: ``Float`` (``float``) - shape parameter k; must be positive.

    Returns:
        ``Float`` (``float``) - variate drawn from Weibull(k, scale=1).

    Raises:
        ValueError: If ``shape_k <= 0``.
    """
    if shape_k <= 0:
        raise ValueError(f"Shape parameter must be positive, got {shape_k}")
    u = _get_rng().next()
    return _or_infinity(math.pow, -_fdlibm_log(1.0 - u), 1.0 / shape_k)


@platform_function(name="random_bernoulli", inputs=[FloatType], output=IntegerType)
def random_bernoulli(p: float) -> int:
    """Perform a single Bernoulli trial with success probability p.

    Args:
        p: ``Float`` (``float``) - success probability in ``[0, 1]``.

    Returns:
        ``Integer`` (``int``) - ``1`` with probability ``p``, ``0`` with
        probability ``1 - p``.

    Raises:
        ValueError: If ``p`` is not in ``[0, 1]``.
    """
    if not 0 <= p <= 1:
        raise ValueError(f"Probability must be in [0, 1], got {p}")
    # The draws of the top p of the range succeed.
    return 1 if _get_rng().next() + p >= 1.0 else 0


@platform_function(
    name="random_binomial", inputs=[IntegerType, FloatType], output=IntegerType
)
def random_binomial(n: int, p: float) -> int:
    """Sample the number of successes in n independent Bernoulli trials.

    Args:
        n: ``Integer`` (``int``) - number of trials; must be non-negative.
        p: ``Float`` (``float``) - success probability per trial in ``[0, 1]``.

    Returns:
        ``Integer`` (``int``) - number of successes in ``[0, n]``.

    Raises:
        ValueError: If ``n < 0`` or ``p`` is not in ``[0, 1]``.
    """
    if n < 0:
        raise ValueError(f"Number of trials must be non-negative, got {n}")
    if not 0 <= p <= 1:
        raise ValueError(f"Probability must be in [0, 1], got {p}")

    rng = _get_rng()
    count = 0
    for _ in range(n):
        if rng.next() < p:
            count += 1
    return count


@platform_function(name="random_geometric", inputs=[FloatType], output=IntegerType)
def random_geometric(p: float) -> int:
    """Sample the number of trials until the first success in a Bernoulli process.

    Args:
        p: ``Float`` (``float``) - success probability per trial in ``(0, 1)``.

    Returns:
        ``Integer`` (``int``) - number of trials (>= 1) until first success.

    Raises:
        ValueError: If ``p`` is not in ``(0, 1)``, or is so small that there is
            no finite count.
    """
    if not 0 < p < 1:
        raise ValueError(f"Probability must be in (0, 1), got {p}")
    u = _get_rng().next()
    log_q = _fdlibm_log(1.0 - p)
    trials = 1.0 + _fdlibm_log(u) * (1.0 / log_q) if log_q != 0.0 else math.inf
    return _count(trials)


def _count(x: float) -> int:
    """The whole number at or below ``x``, refused when no Integer holds it."""
    if not -(2.0**63) <= x < 2.0**63:
        raise ValueError(f"The draw {x} cannot be converted to an Integer")
    return math.floor(x)


# The Poisson draws are ported from the npm package `random`
# (https://github.com/transitive-bullshit/random), as east-node-std's are:
#
# Copyright (c) 2018 Travis Fischer
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.

_LOG_SQRT_2PI = 0.91893853320467267
_LOG_FACTORIAL = (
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
)


def _poisson_by_inversion(rng: RNG, rate: float) -> int:
    """A Poisson count for a rate below 10: the first whose cumulative
    probability reaches the draw."""
    u = rng.next()
    p = math.exp(-rate)
    x = 0
    while u > p:
        u -= p
        x += 1
        p = rate * p / x
    return x


def _poisson_by_rejection(rng: RNG, rate: float) -> int:
    """A Poisson count for a rate of 10 or more: Hoermann's transformed
    rejection (PTRS, "The transformed rejection method for generating Poisson
    random variables", 1993), its mean and variance the rate's own."""
    smu = math.sqrt(rate)
    b = 0.931 + 2.53 * smu
    a = -0.059 + 0.02483 * b
    inv_alpha = 1.1239 + 1.1328 / (b - 3.4)
    v_r = 0.9277 - 3.6224 / (b - 2)
    while True:
        v = rng.next()
        if v <= 0.86 * v_r:
            u = v / v_r - 0.43
            return _count((2 * a / (0.5 - abs(u)) + b) * u + rate + 0.445)
        if v >= v_r:
            u = rng.next() - 0.5
        else:
            u = v / v_r - 0.93
            u = (-0.5 if u < 0 else 0.5) - u
            v = rng.next() * v_r
        us = 0.5 - abs(u)
        if us < 0.013 and v > us:
            continue
        k = _count((2 * a / us + b) * u + rate + 0.445)
        v = v * inv_alpha / (a / (us * us) + b)
        if k >= 10:
            t = (
                (k + 0.5) * _fdlibm_log(rate / k)
                - rate
                - _LOG_SQRT_2PI
                + k
                - (1 / 12.0 - (1 / 360.0 - 1 / (1260.0 * k * k)) / (k * k)) / k
            )
            if _fdlibm_log(v * smu) <= t:
                return k
        elif k >= 0 and _fdlibm_log(v) <= k * _fdlibm_log(rate) - rate - _LOG_FACTORIAL[k]:
            return k


@platform_function(name="random_poisson", inputs=[FloatType], output=IntegerType)
def random_poisson(lambda_rate: float) -> int:
    """Sample the number of events from a Poisson process with rate lambda.

    Args:
        lambda_rate: ``Float`` (``float``) - mean number of events per
            interval; must be positive.

    Returns:
        ``Integer`` (``int``) - non-negative event count drawn from
        Poisson(lambda).

    Raises:
        ValueError: If ``lambda_rate`` is not positive.
    """
    if not lambda_rate > 0:
        raise ValueError(f"Lambda rate must be positive, got {lambda_rate}")
    if lambda_rate == math.inf:
        raise ValueError(f"The draw {lambda_rate} cannot be converted to an Integer")
    draw = _poisson_by_inversion if lambda_rate < 10 else _poisson_by_rejection
    return draw(_get_rng(), lambda_rate)


@platform_function(name="random_pareto", inputs=[FloatType], output=FloatType)
def random_pareto(alpha: float) -> float:
    """Sample a random float from a Pareto distribution with scale 1.

    ``exp``, ``log``, ``pow``, ``sin``, ``cos`` and ``tan`` may differ in the
    last digits between runners, machines and releases, and so may Random's
    log-normal, Weibull and Pareto draws. Don't make a key of one.

    Args:
        alpha: ``Float`` (``float``) - shape parameter alpha; must not be
            negative.

    Returns:
        ``Float`` (``float``) - variate drawn from Pareto(alpha, scale=1);
        always >= 1.0.

    Raises:
        ValueError: If ``alpha < 0``.
    """
    if alpha < 0:
        raise ValueError(f"Alpha must be non-negative, got {alpha}")
    u = _get_rng().next()
    p = math.pow(1.0 - u, 1.0 / alpha if alpha else math.inf)
    return 1.0 / p if p else math.inf


@platform_function(
    name="random_log_normal", inputs=[FloatType, FloatType], output=FloatType
)
def random_log_normal(mu: float, sigma: float) -> float:
    """Sample a random float from a log-normal distribution.

    ``exp``, ``log``, ``pow``, ``sin``, ``cos`` and ``tan`` may differ in the
    last digits between runners, machines and releases, and so may Random's
    log-normal, Weibull and Pareto draws. Don't make a key of one.

    Args:
        mu: ``Float`` (``float``) - mean of the underlying normal distribution
            (log-space mean).
        sigma: ``Float`` (``float``) - standard deviation of the underlying
            normal distribution (log-space std).

    Returns:
        ``Float`` (``float``) - strictly positive variate drawn from
        LogNormal(mu, sigma).
    """
    z = random_normal()
    return _or_infinity(math.exp, mu + sigma * z)


@platform_function(name="random_irwin_hall", inputs=[IntegerType], output=FloatType)
def random_irwin_hall(n: int) -> float:
    """Sample the sum of n independent Uniform(0, 1) random variables.

    Args:
        n: ``Integer`` (``int``) - number of variables to sum; must not be
            negative.

    Returns:
        ``Float`` (``float``) - sum in the range ``[0, n]``.

    Raises:
        ValueError: If ``n < 0``.
    """
    if n < 0:
        raise ValueError(f"n must be non-negative, got {n}")
    rng = _get_rng()
    total = 0.0
    for _ in range(n):  # sum() keeps what each step rounds off, and no other runtime does
        total += rng.next()
    return total


@platform_function(name="random_bates", inputs=[IntegerType], output=FloatType)
def random_bates(n: int) -> float:
    """Sample the mean of n independent Uniform(0, 1) random variables.

    Args:
        n: ``Integer`` (``int``) - number of variables to average; must be
            positive.

    Returns:
        ``Float`` (``float``) - mean in the range ``[0, 1]``.

    Raises:
        ValueError: If ``n <= 0``.
    """
    if n <= 0:
        raise ValueError(f"n must be positive, got {n}")
    return random_irwin_hall(n) / n


@platform_function(name="random_seed", inputs=[IntegerType], output=NullType)
def random_seed(seed: int) -> None:
    """Seed the random number generator for reproducible sequences.

    Switches the global RNG from the cryptographically secure default to a
    deterministic XorShift128+ PRNG. Uses the same algorithm as the
    TypeScript implementation so sequences are reproducible across platforms
    with the same seed. Do not call this when cryptographic security is
    required.

    Args:
        seed: ``Integer`` (``int``) - seed value.
    """
    _set_rng(XorShift128RNG(seed))


# Collected from the @platform_function decorations above.
random_impl = platform_functions(__name__)


__all__ = [
    "random_impl",
    "random_uniform",
    "random_normal",
    "random_range",
    "random_exponential",
    "random_weibull",
    "random_bernoulli",
    "random_binomial",
    "random_geometric",
    "random_poisson",
    "random_pareto",
    "random_log_normal",
    "random_irwin_hall",
    "random_bates",
    "random_seed",
]
