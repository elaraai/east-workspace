/*
 * Builtins over data that can be anything: what they refuse and what they
 * give for inputs a decoder or a program can produce — strings that are not
 * UTF-8, regular expressions that cannot answer, sizes that cannot be had,
 * rows of different widths. Each refusal is in the words TypeScript uses
 * where it has them. Run under ASan/LSan for the reads and writes it bounds.
 */
#include <east/builtins.h>
#include <east/compiler.h>
#include <east/east.h>
#include <east/type_of_type.h>
#include <east/types.h>
#include <east/values.h>

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

#define CHECK(cond, ...)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fprintf(stderr, "\n");                                                                 \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

static BuiltinRegistry *g_reg;

/* Runs builtin `name` with type parameters `tp` over `args`: its result,
 * owned, or NULL with *err the error it posted (owned). */
static EastValue *run_tp(const char *name, EastType **tp, size_t ntp, EastValue **args, size_t n,
                         char **err)
{
    free(east_builtin_get_error());
    *err = NULL;
    BuiltinImpl impl = builtin_registry_get(g_reg, name, tp, ntp);
    if (!impl) {
        *err = strdup("no such builtin");
        return NULL;
    }
    EastValue *r = impl(args, n);
    if (!r) *err = east_builtin_get_error();
    return r;
}

static EastValue *run(const char *name, EastValue **args, size_t n, char **err)
{
    return run_tp(name, NULL, 0, args, n, err);
}

/* Whether a builtin failed with an error that starts with `prefix`; the
 * error and any result are dropped. */
static bool fails_with(EastValue *r, char *err, const char *prefix)
{
    bool ok = r == NULL && err && strncmp(err, prefix, strlen(prefix)) == 0;
    east_value_release(r);
    free(err);
    return ok;
}

static EastValue *str(const char *bytes, size_t len)
{
    return east_string_len(bytes, len);
}

static bool string_is(EastValue *v, const char *bytes, size_t len)
{
    return v && v->kind == EAST_VAL_STRING && v->data.string.len == len &&
           memcmp(v->data.string.data, bytes, len) == 0;
}

/* ------------------------------------------------------------------ */
/* Strings                                                             */
/* ------------------------------------------------------------------ */

static void test_strings(void)
{
    char *err = NULL;
    EastValue *r;

    /* StringRepeat to a length no size can say fails as JavaScript's
     * repeat does; the empty string repeats to the empty string. */
    {
        EastValue *abc = str("abc", 3), *empty = str("", 0);
        EastValue *wrapping = east_integer(6148914691236517206LL), *max = east_integer(INT64_MAX);
        r = run("StringRepeat", (EastValue *[]){abc, wrapping}, 2, &err);
        CHECK(fails_with(r, err, "Invalid string length"), "repeat: a wrapping length is refused");
        r = run("StringRepeat", (EastValue *[]){abc, max}, 2, &err);
        CHECK(fails_with(r, err, "Invalid string length"), "repeat: INT64_MAX copies are refused");
        r = run("StringRepeat", (EastValue *[]){empty, max}, 2, &err);
        CHECK(string_is(r, "", 0), "repeat: the empty string stays empty");
        east_value_release(r);
        free(err);
        east_value_release(abc);
        east_value_release(empty);
        east_value_release(wrapping);
        east_value_release(max);
    }

    /* A sequence cut short by the end of the string is one invalid byte:
     * nothing is read or copied past the string. */
    {
        EastValue *s = str("ab\xF0", 3);
        r = run("StringLength", (EastValue *[]){s}, 1, &err);
        CHECK(r && r->data.integer == 3, "length: the cut sequence is one code point");
        east_value_release(r);
        free(err);
        EastValue *zero = east_integer(0), *two = east_integer(2), *three = east_integer(3);
        r = run("StringSubstring", (EastValue *[]){s, zero, three}, 3, &err);
        CHECK(string_is(r, "ab\xF0", 3), "substring: the whole string, no byte past it");
        east_value_release(r);
        free(err);
        r = run("StringSubstring", (EastValue *[]){s, two, three}, 3, &err);
        CHECK(string_is(r, "\xF0", 1), "substring: the cut sequence alone");
        east_value_release(r);
        free(err);
        EastValue *dash = str("-", 1), *nothing = str("", 0);
        r = run("StringReplace", (EastValue *[]){s, nothing, dash}, 3, &err);
        CHECK(string_is(r, "-a-b-\xF0-", 7), "replace: one insert per code point, none past");
        east_value_release(r);
        free(err);
        east_value_release(dash);
        east_value_release(nothing);
        east_value_release(zero);
        east_value_release(two);
        east_value_release(three);
        east_value_release(s);

        s = str("ab\xF0\x9F", 4);
        r = run("StringLength", (EastValue *[]){s}, 1, &err);
        CHECK(r && r->data.integer == 4, "length: each byte of a cut sequence is one code point");
        east_value_release(r);
        free(err);
        east_value_release(s);

        /* A string held apart from its value (past the inline size): the
         * copy stops at its last byte. */
        char longer[61];
        memset(longer, 'a', 60);
        longer[60] = (char)0xF0;
        s = str(longer, 61);
        EastValue *from = east_integer(0), *to = east_integer(61);
        r = run("StringSubstring", (EastValue *[]){s, from, to}, 3, &err);
        CHECK(string_is(r, longer, 61), "substring: a heap string, no byte past it");
        east_value_release(r);
        free(err);
        east_value_release(from);
        east_value_release(to);
        east_value_release(s);

        s = str("ab\xE2\x82", 4);
        EastValue *by_code_point = str("", 0);
        r = run("StringSplit", (EastValue *[]){s, by_code_point}, 2, &err);
        bool four = r && east_array_len(r) == 4 && string_is(east_array_get(r, 2), "\xE2", 1) &&
                    string_is(east_array_get(r, 3), "\x82", 1);
        CHECK(four, "split: a cut sequence is two pieces of one byte");
        east_value_release(r);
        free(err);
        east_value_release(by_code_point);
        east_value_release(s);

        s = str("A\xF0\x9F", 3);
        r = run("StringLowerCase", (EastValue *[]){s}, 1, &err);
        CHECK(string_is(r, "a\xEF\xBF\xBD\xEF\xBF\xBD", 7),
              "lowerCase: each byte of a cut sequence is U+FFFD");
        east_value_release(r);
        free(err);
        east_value_release(s);
        s = str("a\xE2", 2);
        r = run("StringUpperCase", (EastValue *[]){s}, 1, &err);
        CHECK(string_is(r, "A\xEF\xBF\xBD", 4), "upperCase: a cut sequence is U+FFFD");
        east_value_release(r);
        free(err);
        east_value_release(s);
    }

    /* A regular expression that cannot answer fails, never reads as no
     * match: text that is not UTF-8, and a match past PCRE2's limit. */
    {
        EastValue *bad = str("a\xFF", 2), *a = str("a", 1), *none = str("", 0), *b = str("b", 1);
        r = run("RegexContains", (EastValue *[]){bad, a, none}, 3, &err);
        CHECK(fails_with(r, err, "Regular expression match failed: "),
              "regexContains: text that is not UTF-8 is an error");
        r = run("RegexIndexOf", (EastValue *[]){bad, a, none}, 3, &err);
        CHECK(fails_with(r, err, "Regular expression match failed: "),
              "regexIndexOf: text that is not UTF-8 is an error");
        r = run("RegexReplace", (EastValue *[]){bad, a, none, b}, 4, &err);
        CHECK(fails_with(r, err, "Regular expression match failed: "),
              "regexReplace: text that is not UTF-8 is an error");

        char runaway[41];
        memset(runaway, 'a', 40);
        runaway[40] = 'b';
        EastValue *subject = str(runaway, 41), *nested = str("^(a+)+$", 7);
        r = run("RegexContains", (EastValue *[]){subject, nested, none}, 3, &err);
        CHECK(fails_with(r, err, "Regular expression match failed: "),
              "regexContains: a match past PCRE2's limit is an error");
        east_value_release(subject);
        east_value_release(nested);

        /* The pattern is read at its length: a NUL in it is matched. */
        EastValue *with_nul = str("a\0x", 3);
        r = run("RegexContains", (EastValue *[]){a, with_nul, none}, 3, &err);
        CHECK(r && r->kind == EAST_VAL_BOOLEAN && !r->data.boolean,
              "regexContains: the pattern's NUL and what follows it are matched");
        east_value_release(r);
        free(err);
        east_value_release(with_nul);

        EastValue *ab = str("ab", 2), *named = str("(?<x>a)", 7), *bracketed = str("[$<x>]", 6);
        r = run("RegexReplace", (EastValue *[]){ab, named, none, bracketed}, 4, &err);
        CHECK(string_is(r, "[a]b", 4), "regexReplace: a named group");
        east_value_release(r);
        free(err);
        east_value_release(ab);
        east_value_release(named);
        east_value_release(bracketed);
        east_value_release(bad);
        east_value_release(a);
        east_value_release(none);
        east_value_release(b);
    }
}

/* ------------------------------------------------------------------ */
/* Blobs                                                               */
/* ------------------------------------------------------------------ */

static void test_blobs(void)
{
    char *err = NULL;
    EastValue *r;
    /* A surrogate that is not half of a pair, or a byte past the last code
     * unit, is not UTF-16 — as TypeScript's fatal decoder refuses it. */
    static const uint8_t lone_high[] = {0xFF, 0xFE, 0x00, 0xD8, 0x41, 0x00};
    static const uint8_t lone_low[] = {0xFF, 0xFE, 0x00, 0xDC};
    static const uint8_t odd[] = {0xFF, 0xFE, 0x41, 0x00, 0x42};
    static const uint8_t pair[] = {0xFF, 0xFE, 0x3D, 0xD8, 0x00, 0xDE};
    const struct {
        const uint8_t *bytes;
        size_t len;
    } refused[] = {{lone_high, sizeof lone_high}, {lone_low, sizeof lone_low}, {odd, sizeof odd}};
    for (size_t i = 0; i < sizeof refused / sizeof *refused; i++) {
        EastValue *blob = east_blob(refused[i].bytes, refused[i].len);
        r = run("BlobDecodeUtf16", (EastValue *[]){blob}, 1, &err);
        CHECK(fails_with(r, err, "Blob is not valid UTF-16"), "decodeUtf16: case %zu refused", i);
        east_value_release(blob);
    }
    EastValue *blob = east_blob(pair, sizeof pair);
    r = run("BlobDecodeUtf16", (EastValue *[]){blob}, 1, &err);
    CHECK(string_is(r, "\xF0\x9F\x98\x80", 4), "decodeUtf16: a surrogate pair");
    east_value_release(r);
    free(err);
    east_value_release(blob);
}

/* ------------------------------------------------------------------ */
/* Prints                                                              */
/* ------------------------------------------------------------------ */

/* A printer that gives nothing fails the print: never the text "null" for
 * JSON, never the empty text for East text. A value nested past the shared
 * depth bound is one the JSON encoder refuses. */
static void test_prints(void)
{
    char *err = NULL;
    EastType *rec = east_recursive_type_new();
    EastType *arr = rec ? east_array_type(rec) : NULL;
    CHECK(rec && arr, "prints: a recursive type builds");
    if (!rec || !arr) return;
    east_recursive_type_set(rec, arr);
    EastValue *v = east_array_new(rec);
    for (int i = 0; v && i < 1500; i++) {
        EastValue *outer = east_array_new(rec);
        if (outer) east_array_push(outer, v);
        east_value_release(v);
        v = outer;
    }
    CHECK(v != NULL, "prints: a deep value builds");
    if (!v) return;
    EastType *tp[] = {rec};
    EastValue *r = run_tp("StringPrintJSON", tp, 1, (EastValue *[]){v}, 1, &err);
    bool refused = r == NULL && err &&
                   strcmp(err, "Failed to print JSON: the value is nested too deeply") == 0;
    bool written =
        r && r->kind == EAST_VAL_STRING && r->data.string.len > 0 && r->data.string.data[0] == '[';
    CHECK(refused || written, "printJSON: a deep value is written or refused, never \"null\" (%s)",
          err ? err : (r && r->kind == EAST_VAL_STRING ? r->data.string.data : "?"));
    east_value_release(r);
    free(err);
    r = run_tp("Print", tp, 1, (EastValue *[]){v}, 1, &err);
    refused = r == NULL && err &&
              strcmp(err, "Failed to print value: the value is nested too deeply") == 0;
    written = r && r->kind == EAST_VAL_STRING && r->data.string.len > 0;
    CHECK(refused || written, "print: a deep value is written or refused, never empty");
    east_value_release(r);
    free(err);
    east_value_release(v);
}

/* ------------------------------------------------------------------ */
/* Matrices and vectors                                                */
/* ------------------------------------------------------------------ */

static EastValue *floats(size_t n, double first)
{
    EastValue *v = east_vector_new(&east_float_type, n);
    for (size_t i = 0; v && i < n; i++)
        ((double *)v->data.vector.data)[i] = first + (double)i;
    return v;
}

static bool floats_are(EastValue *m, const double *want, size_t n)
{
    if (!m || m->kind != EAST_VAL_MATRIX || m->data.matrix.rows * m->data.matrix.cols != n)
        return false;
    for (size_t i = 0; i < n; i++)
        if (((double *)m->data.matrix.data)[i] != want[i]) return false;
    return true;
}

/* MatrixMapRows' callback: row r of the result is the vector of widths[r]
 * elements 10r+1, 10r+2, .... */
static const size_t *g_widths;

static EvalResult rows_of_widths(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)self;
    (void)n;
    int64_t r = args[1]->data.integer;
    EastValue *row = floats(g_widths[r], 10.0 * (double)r + 1.0);
    return row ? eval_ok(row) : eval_error("out of memory");
}

static void test_matrices(void)
{
    char *err = NULL;
    EastValue *r;
    EastType *float_tp[] = {&east_float_type};

    /* Rows of different widths are refused as TypeScript refuses them,
     * before anything is copied from a shorter row. */
    {
        EastValue *outer = east_array_new(east_array_type(&east_float_type));
        EastValue *wide = east_array_new(&east_float_type),
                  *narrow = east_array_new(&east_float_type);
        EastValue *x = east_float(1.0);
        east_array_push(wide, x);
        east_array_push(wide, x);
        east_array_push(narrow, x);
        east_array_push(outer, wide);
        east_array_push(outer, narrow);
        r = run_tp("MatrixFromArray", float_tp, 1, (EastValue *[]){outer}, 1, &err);
        CHECK(fails_with(r, err, "Jagged array: row 0 has 2 columns but row 1 has 1"),
              "fromArray: a ragged row is refused");
        east_value_release(x);
        east_value_release(wide);
        east_value_release(narrow);
        east_value_release(outer);

        EastValue *rows = east_array_new(east_vector_type(&east_float_type));
        EastValue *two = floats(2, 1.0), *none = floats(0, 0.0);
        east_array_push(rows, two);
        east_array_push(rows, none);
        r = run_tp("MatrixFromRows", float_tp, 1, (EastValue *[]){rows}, 1, &err);
        CHECK(fails_with(r, err, "Jagged rows: row 0 has 2 columns but row 1 has 0"),
              "fromRows: a ragged row is refused");
        east_value_release(two);
        east_value_release(none);
        east_value_release(rows);
    }

    /* MatrixMapRows writes each row as TypeScript's TypedArray.set does,
     * at r * (the first row's width): a shorter row at its own length, the
     * rest of its place zero; a longer one into the next row's place; one
     * past the end of the matrix refused. */
    {
        EastValue *m = east_matrix_new(&east_float_type, 3, 1);
        EastValue *fn = east_foreign_function(rows_of_widths, NULL, NULL, NULL);
        static const size_t shorter[] = {3, 1, 2};
        g_widths = shorter;
        r = run_tp("MatrixMapRows", float_tp, 1, (EastValue *[]){m, fn}, 2, &err);
        static const double shorter_want[] = {1, 2, 3, 11, 0, 0, 21, 22, 0};
        CHECK(floats_are(r, shorter_want, 9), "mapRows: a shorter row is copied at its length");
        east_value_release(r);
        free(err);
        static const size_t longer[] = {1, 2, 1};
        g_widths = longer;
        r = run_tp("MatrixMapRows", float_tp, 1, (EastValue *[]){m, fn}, 2, &err);
        static const double longer_want[] = {1, 11, 21};
        CHECK(floats_are(r, longer_want, 3), "mapRows: a longer row runs into the next's place");
        east_value_release(r);
        free(err);
        static const size_t past_end[] = {1, 1, 2};
        g_widths = past_end;
        r = run_tp("MatrixMapRows", float_tp, 1, (EastValue *[]){m, fn}, 2, &err);
        CHECK(fails_with(r, err, "offset is out of bounds"),
              "mapRows: a row past the end of the matrix is refused");
        east_value_release(fn);
        east_value_release(m);
    }

    /* Dimensions: a negative one fails as a typed array's length does; a
     * shape no matrix can have fails, never a matrix walked row by row. */
    {
        EastValue *neg = east_integer(-1), *two = east_integer(2), *zero = east_integer(0);
        EastValue *huge = east_integer(INT64_MAX), *one = east_float(1.0);
        r = run_tp("MatrixZeros", float_tp, 1, (EastValue *[]){neg, two}, 2, &err);
        CHECK(fails_with(r, err, "Invalid typed array length: -2"), "zeros: a negative dimension");
        r = run_tp("MatrixOnes", float_tp, 1, (EastValue *[]){two, neg}, 2, &err);
        CHECK(fails_with(r, err, "Invalid typed array length: -2"), "ones: a negative dimension");
        r = run_tp("MatrixFill", float_tp, 1, (EastValue *[]){huge, zero, one}, 3, &err);
        CHECK(fails_with(r, err, "Matrix too large"), "fill: rows no matrix can have");
        r = run_tp("MatrixZeros", float_tp, 1, (EastValue *[]){zero, huge}, 2, &err);
        CHECK(fails_with(r, err, "Matrix too large"), "zeros: columns no matrix can have");
        r = run_tp("MatrixFill", float_tp, 1, (EastValue *[]){two, zero, one}, 3, &err);
        CHECK(r && r->data.matrix.rows == 2 && r->data.matrix.cols == 0, "fill: 2 rows of none");
        east_value_release(r);
        free(err);
        east_value_release(neg);
        east_value_release(two);
        east_value_release(zero);
        east_value_release(huge);
        east_value_release(one);
    }

    /* Vectors: a negative length, and a reshape whose product is the
     * length only through negative or wrapping factors, are refused. */
    {
        EastValue *v = floats(4, 1.0);
        EastValue *neg = east_integer(-3), *m1 = east_integer(-1), *m4 = east_integer(-4);
        EastValue *two = east_integer(2), *half = east_integer(INT64_MIN / 2);
        r = run_tp("VectorZeros", float_tp, 1, (EastValue *[]){neg}, 1, &err);
        CHECK(fails_with(r, err, "Invalid typed array length: -3"), "vector zeros: negative");
        r = run_tp("VectorFill", float_tp, 1, (EastValue *[]){neg, two}, 2, &err);
        CHECK(fails_with(r, err, "Invalid typed array length: -3"), "vector fill: negative");
        r = run("VectorToMatrix", (EastValue *[]){v, m1, m4}, 3, &err);
        CHECK(fails_with(r, err, "Cannot reshape vector of length 4 to matrix -1\xC3\x97-4"),
              "toMatrix: negative factors are refused");
        r = run("VectorToMatrix", (EastValue *[]){v, half, two}, 3, &err);
        CHECK(fails_with(r, err, "Cannot reshape vector of length 4 to matrix "),
              "toMatrix: a product that wraps is refused");
        r = run("VectorToMatrix", (EastValue *[]){v, two, two}, 3, &err);
        CHECK(r && r->kind == EAST_VAL_MATRIX && r->data.matrix.rows == 2, "toMatrix: 2x2");
        east_value_release(r);
        free(err);
        east_value_release(v);
        east_value_release(neg);
        east_value_release(m1);
        east_value_release(m4);
        east_value_release(two);
        east_value_release(half);
    }
}

/* ------------------------------------------------------------------ */
/* Integers                                                            */
/* ------------------------------------------------------------------ */

static int64_t int_of(const char *name, EastValue **args, size_t n)
{
    char *err = NULL;
    EastValue *r = run(name, args, n, &err);
    int64_t out = r && r->kind == EAST_VAL_INTEGER ? r->data.integer : 0x5EED;
    east_value_release(r);
    free(err);
    return out;
}

/* Integer arithmetic wraps at 64 bits, as TypeScript's BigInt.asIntN(64,
 * ...) wraps it, and |INT64_MIN| is taken as BigInt takes it. */
static void test_integers(void)
{
    EastValue *max = east_integer(INT64_MAX), *min = east_integer(INT64_MIN);
    EastValue *one = east_integer(1), *three = east_integer(3), *e64 = east_integer(64);
    EastValue *two = east_integer(2);
    CHECK(int_of("IntegerAdd", (EastValue *[]){max, one}, 2) == INT64_MIN, "add wraps");
    CHECK(int_of("IntegerSubtract", (EastValue *[]){min, one}, 2) == INT64_MAX, "subtract wraps");
    CHECK(int_of("IntegerMultiply", (EastValue *[]){max, two}, 2) == -2, "multiply wraps");
    CHECK(int_of("IntegerNegate", (EastValue *[]){min}, 1) == INT64_MIN, "negate wraps");
    CHECK(int_of("IntegerAbs", (EastValue *[]){min}, 1) == INT64_MIN, "abs wraps");
    /* 3^64 mod 2^64, as a signed 64-bit value */
    CHECK(int_of("IntegerPow", (EastValue *[]){three, e64}, 2) == 0x7932278C797EBD01LL,
          "pow wraps");
    /* |INT64_MIN| is 2^63, as the reference takes it in BigInt: 63 halvings. */
    CHECK(int_of("IntegerLog", (EastValue *[]){min, two}, 2) == 63, "log of INT64_MIN");

    EastValue *v = east_vector_new(&east_integer_type, 2);
    ((int64_t *)v->data.vector.data)[0] = INT64_MAX;
    ((int64_t *)v->data.vector.data)[1] = 1;
    CHECK(int_of("VectorSum", (EastValue *[]){v}, 1) == INT64_MIN, "vector sum wraps");
    CHECK(int_of("VectorDot", (EastValue *[]){v, v}, 2) == 2, "vector dot wraps");
    east_value_release(v);

    east_value_release(max);
    east_value_release(min);
    east_value_release(one);
    east_value_release(three);
    east_value_release(e64);
    east_value_release(two);
}

/* ------------------------------------------------------------------ */
/* DateTimes                                                           */
/* ------------------------------------------------------------------ */

/* An instant no int64 of milliseconds holds is refused, never wrapped to an
 * unrelated one; a literal's NUL is printed as itself. */
static void test_datetimes(void)
{
    char *err = NULL;
    EastValue *r;
    EastValue *latest = east_datetime(INT64_MAX), *earliest = east_datetime(INT64_MIN);
    EastValue *one = east_integer(1), *zero = east_integer(0), *max = east_integer(INT64_MAX);
    EastValue *min = east_integer(INT64_MIN);
    r = run("DateTimeAddMilliseconds", (EastValue *[]){latest, one}, 2, &err);
    CHECK(fails_with(r, err, "DateTime out of range"), "add: past the last instant");
    r = run("DateTimeDurationMilliseconds", (EastValue *[]){latest, earliest}, 2, &err);
    CHECK(fails_with(r, err, "DateTime out of range"), "duration: past an int64");
    r = run("DateTimeFromComponents", (EastValue *[]){max, one, one, zero, zero, zero, zero}, 7,
            &err);
    CHECK(fails_with(r, err, "DateTime out of range"), "fromComponents: a year past an int64");
    r = run("DateTimeFromComponents", (EastValue *[]){zero, min, min, min, min, min, min}, 7, &err);
    CHECK(fails_with(r, err, "DateTime out of range"), "fromComponents: every part at its least");

    EastValue *y = east_integer(2024), *m = east_integer(14), *h = east_integer(-1);
    r = run("DateTimeFromComponents", (EastValue *[]){y, m, one, zero, zero, zero, zero}, 7, &err);
    CHECK(r && r->data.datetime == 1738368000000LL, "fromComponents: month 14 rolls into 2025");
    east_value_release(r);
    free(err);
    EastValue *y1970 = east_integer(1970), *s = east_integer(59), *mn = east_integer(59);
    r = run("DateTimeFromComponents", (EastValue *[]){y1970, one, one, h, zero, zero, zero}, 7,
            &err);
    CHECK(r && r->data.datetime == -3600000LL, "fromComponents: hour -1 rolls back a day");
    east_value_release(r);
    free(err);

    const char *names[] = {"literal"};
    EastType *types[] = {&east_string_type};
    EastType *tok_t = east_variant_type(names, types, 1);
    EastValue *lit = str("a\0b", 3);
    EastValue *tok = east_variant_new("literal", lit, tok_t);
    EastValue *tokens = east_array_new(tok_t);
    east_array_push(tokens, tok);
    EastValue *epoch = east_datetime(0);
    r = run("DateTimePrintFormat", (EastValue *[]){epoch, tokens}, 2, &err);
    CHECK(string_is(r, "a\0b", 3), "printFormat: a literal's NUL is kept");
    east_value_release(r);
    free(err);

    EastValue *vals[] = {latest, earliest, one, zero, max, min, y,      m,
                         h,      y1970,    s,   mn,   lit, tok, tokens, epoch};
    for (size_t i = 0; i < sizeof vals / sizeof *vals; i++)
        east_value_release(vals[i]);
}

/* ------------------------------------------------------------------ */
/* Patches                                                             */
/* ------------------------------------------------------------------ */

/* An Array patch's key + offset is taken as the reference takes it, as
 * Numbers: a sum past an int64 is an index past the array, never one that
 * wraps back into it. */
static void test_patches(void)
{
    char *err = NULL;
    EastType *arr_t = east_array_type(&east_integer_type);
    /* [T, P]: ApplyPatch reads T alone, but takes both. */
    EastType *tp[] = {arr_t, arr_t};
    EastValue *base = east_array_new(&east_integer_type);
    EastValue *zero = east_integer(0);
    east_array_push(base, zero);
    east_array_push(base, zero);

    const char *fn[] = {"key", "offset", "operation"};
    EastValue *key = east_integer(INT64_MIN), *offset = east_integer(INT64_MIN);
    EastValue *del = east_variant_new("delete", zero, NULL);
    EastValue *entry = east_struct_new(fn, (EastValue *[]){key, offset, del}, 3, NULL);
    EastValue *ops = east_array_new(NULL);
    east_array_push(ops, entry);
    EastValue *patch = east_variant_new("patch", ops, NULL);
    EastValue *r = run_tp("ApplyPatch", tp, 2, (EastValue *[]){base, patch}, 2, &err);
    CHECK(fails_with(r, err, "Cannot delete at index -18446744073709552000 - array length is 2"),
          "applyPatch: a key + offset past an int64 deletes nothing");

    EastValue *vals[] = {base, zero, key, offset, del, entry, ops, patch};
    for (size_t i = 0; i < sizeof vals / sizeof *vals; i++)
        east_value_release(vals[i]);
}

/* ------------------------------------------------------------------ */
/* Replacements inside a filter                                        */
/* ------------------------------------------------------------------ */

/* ArrayFilter and DictFilter keep the element or value their predicate was
 * given, holding no reference of their own: every builtin that can replace
 * one in a locked collection — ArrayUpdate, ArrayMerge, ArrayMergeAll,
 * DictUpdate, DictSwap — keeps what it replaced until the walk ends. The
 * values are strings held apart from their value, so one released too soon
 * is read after it is freed (ASan). */
static EastValue *long_string(int i)
{
    char text[96];
    snprintf(text, sizeof text,
             "value %d ................................................................", i);
    return east_string(text);
}

static bool strings_are(EastValue *arr, int first, size_t n)
{
    if (!arr || arr->kind != EAST_VAL_ARRAY || east_array_len(arr) != n) return false;
    for (size_t i = 0; i < n; i++) {
        EastValue *want = long_string(first + (int)i);
        bool same = east_value_equal(east_array_get(arr, i), want);
        east_value_release(want);
        if (!same) return false;
    }
    return true;
}

/* A merge function: the value merged in. */
static EvalResult merged_in(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)self;
    (void)n;
    east_value_retain(args[1]);
    return eval_ok(args[1]);
}

typedef struct {
    const char *how; /* the builtin that replaces */
    EastValue *target;
    EastValue *merge;
    EastValue *others;
} Replacer;

/* A predicate (element or value, index or key) that replaces the entry it is
 * given, letting go of whatever the replacing builtin hands back, and keeps
 * it. */
static EvalResult replace_and_keep(EastCompiledFn *self, EastValue **args, size_t n)
{
    (void)n;
    Replacer *rp = self->invoke_userdata;
    char *err = NULL;
    EastValue *with = long_string(99);
    EastValue *r = NULL;
    if (strcmp(rp->how, "ArrayMergeAll") == 0) {
        if (args[1]->data.integer == 0)
            r = run(rp->how, (EastValue *[]){rp->target, rp->others, rp->merge}, 3, &err);
        else
            r = east_null();
    } else if (strcmp(rp->how, "ArrayMerge") == 0) {
        r = run(rp->how, (EastValue *[]){rp->target, args[1], with, rp->merge}, 4, &err);
    } else {
        /* DictUpdate and DictSwap take [K, V]; ArrayUpdate takes none. */
        EastType *kv[] = {&east_integer_type, &east_string_type};
        bool dict = strncmp(rp->how, "Dict", 4) == 0;
        r = run_tp(rp->how, dict ? kv : NULL, dict ? 2 : 0,
                   (EastValue *[]){rp->target, args[1], with}, 3, &err);
    }
    east_value_release(with);
    east_value_release(r);
    if (!r) {
        EvalResult e = eval_error(err ? err : "replace failed");
        free(err);
        return e;
    }
    free(err);
    return eval_ok(east_boolean(true));
}

static void test_filter_replacements(void)
{
    EastValue *merge = east_foreign_function(merged_in, NULL, NULL, NULL);
    const char *array_ways[] = {"ArrayUpdate", "ArrayMerge", "ArrayMergeAll"};
    for (size_t w = 0; w < 3; w++) {
        EastValue *arr = east_array_new(&east_string_type);
        EastValue *others = east_array_new(&east_string_type);
        for (int i = 0; i < 3; i++) {
            EastValue *s = long_string(i), *t = long_string(99);
            east_array_push(arr, s);
            east_array_push(others, t);
            east_value_release(s);
            east_value_release(t);
        }
        Replacer rp = {array_ways[w], arr, merge, others};
        EastValue *fn = east_foreign_function(replace_and_keep, &rp, NULL, NULL);
        char *err = NULL;
        EastValue *r = run("ArrayFilter", (EastValue *[]){arr, fn}, 2, &err);
        /* Each step reads the element as it stands, as JavaScript's filter
         * does: ArrayMergeAll, run at the first step, replaced the later
         * ones before they were given. */
        bool all = w < 2;
        bool kept = all ? strings_are(r, 0, 3)
                        : r && east_array_len(r) == 3 &&
                              east_value_equal(east_array_get(r, 1), east_array_get(others, 1)) &&
                              east_value_equal(east_array_get(r, 2), east_array_get(others, 2));
        EastValue *first = long_string(0);
        kept = kept && east_value_equal(east_array_get(r, 0), first);
        east_value_release(first);
        CHECK(kept, "filter over %s: keeps the elements given (%s)", array_ways[w], err ? err : "");
        CHECK(east_array_len(arr) == 3 &&
                  east_value_equal(east_array_get(arr, 2), east_array_get(others, 2)),
              "filter over %s: the replacements stand", array_ways[w]);
        free(err);
        east_value_release(r);
        east_value_release(fn);
        east_value_release(others);
        east_value_release(arr);
    }

    const char *dict_ways[] = {"DictUpdate", "DictSwap"};
    for (size_t w = 0; w < 2; w++) {
        for (int size = 3; size <= 300; size += 297) {
            EastValue *d = east_dict_new(&east_integer_type, &east_string_type);
            for (int i = 0; i < size; i++) {
                EastValue *k = east_integer(i), *v = long_string(i);
                east_dict_set(d, k, v);
                east_value_release(k);
                east_value_release(v);
            }
            Replacer rp = {dict_ways[w], d, NULL, NULL};
            EastValue *fn = east_foreign_function(replace_and_keep, &rp, NULL, NULL);
            char *err = NULL;
            EastValue *r = run("DictFilter", (EastValue *[]){d, fn}, 2, &err);
            bool kept = r && r->kind == EAST_VAL_DICT && east_dict_len(r) == (size_t)size;
            for (int i = 0; kept && i < size; i++) {
                EastValue *want = long_string(i);
                kept = east_value_equal(east_dict_val_at(r, (size_t)i), want);
                east_value_release(want);
            }
            CHECK(kept, "dict filter over %s (%d): keeps the values given (%s)", dict_ways[w], size,
                  err ? err : "");
            free(err);
            east_value_release(r);
            east_value_release(fn);
            east_value_release(d);
        }
    }
    east_value_release(merge);
}

/* ------------------------------------------------------------------ */
/* Type parameters                                                     */
/* ------------------------------------------------------------------ */

/* A factory that reads type parameters takes exactly the count TypeScript's
 * builtin table gives the builtin, and gives no implementation for any
 * other — before it reads one. */
static void test_type_params(void)
{
    EastType *t5[] = {&east_integer_type, &east_integer_type, &east_integer_type,
                      &east_integer_type, &east_integer_type};
    const struct {
        const char *name;
        size_t count;
    } takes[] = {{"Equal", 1},         {"Print", 1},         {"StringPrintJSON", 1},
                 {"BlobDecodeCsv", 2}, {"MatrixZeros", 1},   {"VectorMap", 2},
                 {"ArrayTryGet", 1},   {"ArrayFirstMap", 2}, {"ArrayToTree", 3},
                 {"SetInsert", 1},     {"SetFirstMap", 2},   {"SetRange", 3},
                 {"DictGet", 2},       {"DictFirstMap", 3},  {"DictRange", 4},
                 {"DictPrefix", 3},    {"Diff", 2},          {"ApplyPatch", 2}};
    for (size_t i = 0; i < sizeof takes / sizeof *takes; i++) {
        const char *name = takes[i].name;
        size_t want = takes[i].count;
        CHECK(builtin_registry_get(g_reg, name, t5, want) != NULL, "%s: %zu taken", name, want);
        CHECK(builtin_registry_get(g_reg, name, NULL, 0) == NULL, "%s: none refused", name);
        CHECK(builtin_registry_get(g_reg, name, t5, want - 1) == NULL, "%s: one short refused",
              name);
        CHECK(builtin_registry_get(g_reg, name, t5, want + 1) == NULL, "%s: one over refused",
              name);
    }
    /* A builtin that reads none takes whatever it is given. */
    CHECK(builtin_registry_get(g_reg, "ArraySize", t5, 3) != NULL, "ArraySize: reads none");
}

int main(void)
{
    east_type_of_type_init();
    g_reg = builtin_registry_new();
    east_register_all_builtins(g_reg);

    test_strings();
    test_blobs();
    test_prints();
    test_matrices();
    test_integers();
    test_datetimes();
    test_patches();
    test_filter_replacements();
    test_type_params();

    free(east_builtin_get_error());
    builtin_registry_free(g_reg);
    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("builtin data: all checks passed\n");
    return 0;
}
