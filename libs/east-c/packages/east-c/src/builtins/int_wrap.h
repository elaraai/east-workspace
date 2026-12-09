/*
 * 64-bit integer arithmetic for the builtins, without C's undefined signed
 * overflow. East's Integer arithmetic wraps at 64 bits, as TypeScript's
 * BigInt.asIntN(64, ...) (wrapI64) wraps it: done on the unsigned bits, where
 * wrapping is defined, and converted back — the same instructions the signed
 * operation compiles to. Where a result must not wrap (a calendar instant, a
 * position), the checked forms say whether an int64 holds it. Private to the
 * builtins.
 */
#ifndef EAST_BUILTINS_INT_WRAP_H
#define EAST_BUILTINS_INT_WRAP_H

#include <stdbool.h>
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

/* Checked forms, for a result that must not wrap: *out = a op b and true,
 * or false (and *out untouched) when no int64 holds it. */
static inline bool east_i64_add_checked(int64_t a, int64_t b, int64_t *out)
{
#if defined(__GNUC__) || defined(__clang__)
    return !__builtin_add_overflow(a, b, out);
#else
    if ((b > 0 && a > INT64_MAX - b) || (b < 0 && a < INT64_MIN - b)) return false;
    *out = a + b;
    return true;
#endif
}

static inline bool east_i64_sub_checked(int64_t a, int64_t b, int64_t *out)
{
#if defined(__GNUC__) || defined(__clang__)
    return !__builtin_sub_overflow(a, b, out);
#else
    if ((b < 0 && a > INT64_MAX + b) || (b > 0 && a < INT64_MIN + b)) return false;
    *out = a - b;
    return true;
#endif
}

static inline bool east_i64_mul_checked(int64_t a, int64_t b, int64_t *out)
{
#if defined(__GNUC__) || defined(__clang__)
    return !__builtin_mul_overflow(a, b, out);
#else
    if (a > 0 ? (b > 0 ? a > INT64_MAX / b : b < INT64_MIN / a)
              : (b > 0 ? a < INT64_MIN / b : a != 0 && b < INT64_MAX / a))
        return false;
    *out = a * b;
    return true;
#endif
}

#endif
