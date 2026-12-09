/*
 * East's Integer arithmetic wraps at 64 bits, as TypeScript's
 * BigInt.asIntN(64, ...) (wrapI64) wraps it. Done on the unsigned bits, where
 * wrapping is defined, and converted back: the same instructions the signed
 * operation compiles to, without its undefined behaviour on overflow. Private
 * to the builtins.
 */
#ifndef EAST_BUILTINS_INT_WRAP_H
#define EAST_BUILTINS_INT_WRAP_H

#include <stdint.h>

static inline int64_t east_i64_add(int64_t a, int64_t b)
{
    return (int64_t)((uint64_t)a + (uint64_t)b);
}

static inline int64_t east_i64_sub(int64_t a, int64_t b)
{
    return (int64_t)((uint64_t)a - (uint64_t)b);
}

static inline int64_t east_i64_mul(int64_t a, int64_t b)
{
    return (int64_t)((uint64_t)a * (uint64_t)b);
}

static inline int64_t east_i64_neg(int64_t a)
{
    return (int64_t)(0u - (uint64_t)a);
}

/* |a| without wrapping: INT64_MIN's is 2^63. */
static inline uint64_t east_i64_magnitude(int64_t a)
{
    return a < 0 ? 0u - (uint64_t)a : (uint64_t)a;
}

#endif
