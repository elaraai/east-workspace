/*
 * Integer builtin functions.
 */
#include "east/builtins.h"
#include "east/values.h"
#include "int_wrap.h"
#include <stdlib.h>
#include <stdint.h>

/* --- static implementations --- */

/* Add, subtract, multiply, power, negate and abs wrap at 64 bits, as the
 * reference's BigInt.asIntN(64, ...) does (int_wrap.h). */

static EastValue *integer_add(EastValue **args, size_t n)
{
    (void)n;
    return east_integer(east_i64_add(args[0]->data.integer, args[1]->data.integer));
}

static EastValue *integer_subtract(EastValue **args, size_t n)
{
    (void)n;
    return east_integer(east_i64_sub(args[0]->data.integer, args[1]->data.integer));
}

static EastValue *integer_multiply(EastValue **args, size_t n)
{
    (void)n;
    return east_integer(east_i64_mul(args[0]->data.integer, args[1]->data.integer));
}

static EastValue *integer_divide(EastValue **args, size_t n)
{
    (void)n;
    int64_t a = args[0]->data.integer;
    int64_t b = args[1]->data.integer;
    if (b == 0) {
        east_builtin_error("Division by zero");
        return NULL;
    }
    /* INT64_MIN / -1 overflows int64 (SIGFPE on x86); the reference compiler
       wraps via BigInt.asIntN(64, ...), which yields INT64_MIN again */
    if (a == INT64_MIN && b == -1) return east_integer(INT64_MIN);
    /* Truncate toward zero — C99 `/` already does, and it is what the
       reference compiler's BigInt `a / b` does. NOT floored (Python `//`):
       flooring here made `a == (a / b) * b + a % b` false for mixed signs,
       because integer_remainder below takes the sign of the dividend. */
    return east_integer(a / b);
}

static EastValue *integer_remainder(EastValue **args, size_t n)
{
    (void)n;
    int64_t a = args[0]->data.integer;
    int64_t b = args[1]->data.integer;
    if (b == 0) {
        east_builtin_error("Division by zero");
        return NULL;
    }
    /* a % -1 == 0 for all a; also guards the INT64_MIN % -1 SIGFPE */
    if (b == -1) return east_integer(0);
    /* JavaScript-style remainder: result has sign of dividend (truncated division) */
    int64_t r = a % b; /* C99 truncated semantics -- already matches JS */
    return east_integer(r);
}

static EastValue *integer_power(EastValue **args, size_t n)
{
    (void)n;
    int64_t base = args[0]->data.integer;
    int64_t exp = args[1]->data.integer;
    if (exp < 0) return east_integer(0);
    int64_t result = 1;
    while (exp > 0) {
        if (exp & 1) result = east_i64_mul(result, base);
        base = east_i64_mul(base, base);
        exp >>= 1;
    }
    return east_integer(result);
}

static EastValue *integer_negate(EastValue **args, size_t n)
{
    (void)n;
    return east_integer(east_i64_neg(args[0]->data.integer));
}

static EastValue *integer_abs(EastValue **args, size_t n)
{
    (void)n;
    int64_t a = args[0]->data.integer;
    return east_integer(a < 0 ? east_i64_neg(a) : a);
}

static EastValue *integer_sign(EastValue **args, size_t n)
{
    (void)n;
    int64_t a = args[0]->data.integer;
    if (a < 0) return east_integer(-1);
    if (a > 0) return east_integer(1);
    return east_integer(0);
}

static EastValue *integer_log(EastValue **args, size_t n)
{
    (void)n;
    int64_t a = args[0]->data.integer;
    int64_t base = args[1]->data.integer;
    if (a == 0 || base <= 1) return east_integer(0);
    /* The reference takes |a| in BigInt: INT64_MIN's is 2^63, not itself. */
    uint64_t abs_val = east_i64_magnitude(a);
    int64_t result = 0;
    while (abs_val >= (uint64_t)base) {
        abs_val /= (uint64_t)base;
        result++;
    }
    return east_integer(result);
}

static EastValue *integer_to_float(EastValue **args, size_t n)
{
    (void)n;
    return east_float((double)args[0]->data.integer);
}

/* --- factory functions (no type params needed) --- */

static BuiltinImpl integer_add_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_add;
}
static BuiltinImpl integer_subtract_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_subtract;
}
static BuiltinImpl integer_multiply_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_multiply;
}
static BuiltinImpl integer_divide_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_divide;
}
static BuiltinImpl integer_remainder_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_remainder;
}
static BuiltinImpl integer_power_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_power;
}
static BuiltinImpl integer_negate_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_negate;
}
static BuiltinImpl integer_abs_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_abs;
}
static BuiltinImpl integer_sign_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_sign;
}
static BuiltinImpl integer_log_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_log;
}
static BuiltinImpl integer_to_float_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return integer_to_float;
}

/* --- registration --- */

void east_register_integer_builtins(BuiltinRegistry *reg)
{
    builtin_registry_register(reg, "IntegerAdd", integer_add_factory);
    builtin_registry_register(reg, "IntegerSubtract", integer_subtract_factory);
    builtin_registry_register(reg, "IntegerMultiply", integer_multiply_factory);
    builtin_registry_register(reg, "IntegerDivide", integer_divide_factory);
    builtin_registry_register(reg, "IntegerRemainder", integer_remainder_factory);
    builtin_registry_register(reg, "IntegerPow", integer_power_factory);
    builtin_registry_register(reg, "IntegerNegate", integer_negate_factory);
    builtin_registry_register(reg, "IntegerAbs", integer_abs_factory);
    builtin_registry_register(reg, "IntegerSign", integer_sign_factory);
    builtin_registry_register(reg, "IntegerLog", integer_log_factory);
    builtin_registry_register(reg, "IntegerToFloat", integer_to_float_factory);
}
