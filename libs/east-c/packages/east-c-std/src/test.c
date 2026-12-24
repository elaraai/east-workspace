/*
 * Test platform functions for East: what an exported suite calls.
 *
 * `test` runs its body and `describe` its tests, as the Node and python
 * platforms' do, with a line to stderr for each. A test has failed when its
 * body raised an error or testFail was called in it, even where the program
 * caught that: an assertion that something throws catches errors itself.
 *
 * Every test runs whatever failed before it, and the outermost call — the
 * suite, or a test outside one — then ends with an error that counts the
 * failures: a run of a failing suite fails.
 */

#include "east_std/east_std.h"
#include "std_internal.h"
#include <east/arena.h>
#include <east/compat.h>
#include <east/compiler.h>
#include <east/eval_result.h>
#include <east/values.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/* The run under way: how deep the calls of describe and test are, and what
 * has run since the outermost began. */
static struct {
    int depth;
    int run;
    int failed;
    char *said; /* what the first testFail of the test under way said */
} suite;

static double millis_since(const struct timespec *start)
{
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (double)(now.tv_sec - start->tv_sec) * 1000.0 +
           (double)(now.tv_nsec - start->tv_nsec) / 1e6;
}

/* A line of the report: `mark` and the name, indented under what holds it,
 * and how long it took. */
static void report(const char *mark, const EastValue *name, const struct timespec *start)
{
    fprintf(stderr, "%*s[%s] ", 2 * (suite.depth - 1), "", mark);
    fwrite(name->data.string.data, 1, name->data.string.len, stderr);
    if (start) fprintf(stderr, " (%.3fms)", millis_since(start));
    fputc('\n', stderr);
}

/* Why the test or the suite above failed, and where when that is known. */
static void report_failure(const char *message, const EvalResult *r)
{
    int indent = 2 * suite.depth;
    fprintf(stderr, "%*s%s\n", indent, "", message);
    if (r->num_locations > 0 && r->locations[0].filename)
        fprintf(stderr, "%*sat %s:%lld:%lld\n", indent, "", r->locations[0].filename,
                (long long)r->locations[0].line, (long long)r->locations[0].column);
}

static EvalResult run_body(const EastValue *body)
{
    EvalResult r = east_call(body->data.function.compiled, NULL, 0);
    if (r.value) east_value_release(r.value);
    r.value = NULL;
    return r;
}

/* The end of a describe or a test: the outermost one's answer is an error
 * when anything in it failed. */
static EvalResult leave(void)
{
    if (--suite.depth > 0) return eval_ok(east_null());
    int run = suite.run, failed = suite.failed;
    suite.run = suite.failed = 0;
    if (failed == 0) return eval_ok(east_null());
    return east_std_errorf("%d of %d tests failed", failed, run);
}

static EvalResult test_pass(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)args;
    (void)num_args;
    /* No-op: test assertion passed, execution continues normally */
    return eval_ok(east_null());
}

static EvalResult test_fail(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    char *message = east_error_message(args[0]->data.string.data, args[0]->data.string.len);
    if (!message) return eval_error("out of memory");
    EvalResult r = eval_error(message);
    if (suite.said)
        free(message);
    else
        suite.said = message;
    return r;
}

/* A test named "… (x86-64)" pins an answer only x86-64 gives (a native
 * library's own floating point): every harness skips it on another
 * architecture, outside the counts. */
static bool pins_x86_64(const EastValue *name)
{
#if defined(__x86_64__) || defined(_M_X64)
    (void)name;
    return false;
#else
    static const char suffix[] = " (x86-64)";
    size_t n = name->data.string.len, m = sizeof suffix - 1;
    return n >= m && memcmp(name->data.string.data + n - m, suffix, m) == 0;
#endif
}

static EvalResult test_impl(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    struct timespec start;
    clock_gettime(CLOCK_MONOTONIC, &start);
    suite.depth++;
    if (pins_x86_64(args[0])) {
        report("-", args[0], NULL);
        return leave();
    }
    suite.run++;
    free(suite.said);
    suite.said = NULL;
    EvalResult r = run_body(args[1]);
    bool failed = r.status == EVAL_ERROR || suite.said;
    report(failed ? "x" : "+", args[0], &start);
    if (failed) {
        suite.failed++;
        report_failure(r.error_message ? r.error_message : suite.said ? suite.said : "failed", &r);
    }
    eval_result_free(&r);
    free(suite.said);
    suite.said = NULL;
    return leave();
}

static EvalResult describe_impl(EastValue **args, size_t num_args, EastType **input_types,
                                size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    struct timespec start;
    clock_gettime(CLOCK_MONOTONIC, &start);
    suite.depth++;
    int failed_before = suite.failed;
    report(">", args[0], NULL);
    EvalResult r = run_body(args[1]);
    if (r.status == EVAL_ERROR) {
        /* What a hook around the tests raised: as a test of its own. */
        suite.run++;
        suite.failed++;
        report_failure(r.error_message ? r.error_message : "failed", &r);
    }
    eval_result_free(&r);
    report(suite.failed > failed_before ? "x" : "+", args[0], &start);
    return leave();
}

void east_std_register_test(PlatformRegistry *reg)
{
    /* test and describe take a name and an async body () -> Null. */
    EastType *str[] = {&east_string_type};
    EastType *named_body[] = {&east_string_type,
                              east_async_function_type(NULL, 0, &east_null_type)};
    east_std_add(reg, "testPass", test_pass, false, NULL, 0, &east_null_type);
    east_std_add(reg, "testFail", test_fail, false, str, 1, &east_null_type);
    east_std_add(reg, "test", test_impl, true, named_body, 2, &east_null_type);
    east_std_add(reg, "describe", describe_impl, true, named_body, 2, &east_null_type);
}
