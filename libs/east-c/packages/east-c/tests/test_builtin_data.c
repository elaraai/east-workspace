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

int main(void)
{
    east_type_of_type_init();
    g_reg = builtin_registry_new();
    east_register_all_builtins(g_reg);

    test_strings();
    test_blobs();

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
