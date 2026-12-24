/*
 * Suite gate: `test` and `describe` run what they are given, and a suite that
 * fails says so.
 *
 *   - every test's body runs, whatever failed before it;
 *   - a test fails when its body raises an error, and when testFail was
 *     called in it, though the program caught that;
 *   - the outermost call ends with an error that counts the failures, and one
 *     inside another ends with none, so that the rest run;
 *   - the counts start over with the next suite.
 *
 * Suites are built as IR and called as a program calls them.
 */
#include <east/east.h>
#include <east/type_of_type.h>
#include <east_std/east_std.h>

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

static PlatformRegistry *g_platform;
static BuiltinRegistry *g_builtins;
static int g_ran; /* how many bodies called `ran` */

static EvalResult ran(EastValue **args, size_t num_args, EastType **input_types,
                      size_t num_input_types, EastType *output_type)
{
    (void)args;
    (void)num_args;
    (void)input_types;
    (void)num_input_types;
    (void)output_type;
    g_ran++;
    return eval_ok(east_null());
}

static IRNode *text(const char *s)
{
    EastValue *v = east_string(s);
    IRNode *node = ir_value(&east_string_type, v);
    east_value_release(v);
    return node;
}

/* A call of a platform function that returns Null; takes the arguments. */
static IRNode *call(const char *name, IRNode **args, size_t num_args, bool is_async)
{
    IRNode *node = ir_platform(&east_null_type, name, NULL, 0, args, num_args, is_async, false);
    for (size_t i = 0; i < num_args; i++)
        ir_node_release(args[i]);
    return node;
}

/* `() => { first; second }`, as test and describe take a body; takes both. */
static IRNode *body(IRNode *first, IRNode *second)
{
    IRNode *statements[2] = {first, second};
    IRNode *block = ir_block(&east_null_type, statements, second ? 2 : 1);
    EastType *type = east_async_function_type(NULL, 0, &east_null_type);
    IRNode *fn = ir_async_function(type, NULL, 0, NULL, 0, block);
    east_type_release(type);
    ir_node_release(block);
    ir_node_release(first);
    if (second) ir_node_release(second);
    return fn;
}

static IRNode *named(const char *kind, const char *name, IRNode *fn)
{
    return call(kind, (IRNode *[]){text(name), fn}, 2, true);
}

static IRNode *mark(void)
{
    return call("ran", NULL, 0, false);
}

static IRNode *fail(const char *message)
{
    return call("testFail", (IRNode *[]){text(message)}, 1, false);
}

/* testFail inside a `try` whose `catch` takes it. */
static IRNode *caught_fail(void)
{
    IRNode *inner = fail("caught");
    IRNode *quiet = ir_value(&east_null_type, east_null());
    IRNode *node = ir_try_catch(&east_null_type, inner, "message", "stack", quiet, NULL);
    ir_node_release(inner);
    ir_node_release(quiet);
    return node;
}

/* Runs `() => program` and returns its error's message, allocated, or NULL
 * when it ended well; takes the program. */
static char *run(IRNode *program)
{
    EastType *type = east_async_function_type(NULL, 0, &east_null_type);
    IRNode *fn = ir_async_function(type, NULL, 0, NULL, 0, program);
    char *err = NULL;
    EastCompiledFn *compiled = east_compile_fn(fn, g_platform, g_builtins, &err);
    ir_node_release(fn);
    ir_node_release(program);
    east_type_release(type);
    if (!compiled) return err;
    g_ran = 0;
    EvalResult r = east_call(compiled, NULL, 0);
    if (r.status == EVAL_ERROR) err = strdup(r.error_message ? r.error_message : "");
    if (r.value) east_value_release(r.value);
    eval_result_free(&r);
    east_compiled_fn_free(compiled);
    return err;
}

static void ends_with(const char *what, IRNode *program, const char *message, int bodies)
{
    char *err = run(program);
    CHECK(message ? err && strcmp(err, message) == 0 : err == NULL, "%s ended with %s, not %s",
          what, err ? err : "no error", message ? message : "none");
    CHECK(g_ran == bodies, "%s ran %d bodies of %d", what, g_ran, bodies);
    free(err);
}

int main(void)
{
    east_type_of_type_init();
    g_platform = platform_registry_new();
    east_std_register_all(g_platform);
    platform_registry_add(g_platform, "ran", ran, false);
    g_builtins = builtin_registry_new();
    east_register_all_builtins(g_builtins);

    ends_with("a suite that passes",
              named("describe", "passes",
                    body(named("test", "one", body(mark(), NULL)),
                         named("test", "two", body(mark(), NULL)))),
              NULL, 2);
    ends_with("a suite whose first test fails",
              named("describe", "fails",
                    body(named("test", "one", body(mark(), fail("no"))),
                         named("test", "two", body(mark(), NULL)))),
              "1 of 2 tests failed", 2);
    ends_with("a suite that catches testFail's error",
              named("describe", "catches",
                    body(named("test", "one", body(mark(), caught_fail())),
                         named("test", "two", body(mark(), NULL)))),
              "1 of 2 tests failed", 2);
    ends_with("a suite inside a suite",
              named("describe", "outer",
                    body(named("describe", "inner",
                               body(named("test", "one", body(mark(), fail("no"))), NULL)),
                         named("test", "two", body(mark(), NULL)))),
              "1 of 2 tests failed", 2);
    ends_with(
        "a suite whose own body fails",
        named("describe", "hook", body(named("test", "one", body(mark(), NULL)), fail("the hook"))),
        "1 of 2 tests failed", 1);
    ends_with("a test on its own", named("test", "alone", body(mark(), fail("no"))),
              "1 of 1 tests failed", 1);
    ends_with("the suite after one that failed",
              named("describe", "next", body(named("test", "one", body(mark(), NULL)), NULL)), NULL,
              1);

    builtin_registry_free(g_builtins);
    platform_registry_release(g_platform);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_std_suite: OK\n");
    return 0;
}
