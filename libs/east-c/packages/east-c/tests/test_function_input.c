/*
 * A function that is read, by a runner or by the program itself: it has the
 * language's builtins, made by the first lookup that asks for them, whichever
 * thread that is, and no platform, whatever the thread has as it is read.
 */
#include <east/compat.h>
#include <east/east.h>
#include <east/type_of_type.h>

#include <stdio.h>
#include <string.h>

#include "function_input_blobs.h"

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

/* ----- the language's builtins, asked for by four threads at once --------- */

#define THREADS 4
static int arrived = 0;

/* Looks up the first builtin that is registered, and the last. */
static EAST_THREAD_ENTRY looks_up(void *found)
{
    EastType *integers[2] = {&east_integer_type, &east_integer_type};
    __atomic_add_fetch(&arrived, 1, __ATOMIC_ACQ_REL);
    while (__atomic_load_n(&arrived, __ATOMIC_ACQUIRE) < THREADS)
        ;
    bool last = builtin_registry_get(NULL, "Query", integers, 2) != NULL;
    bool first = builtin_registry_get(NULL, "IntegerAdd", NULL, 0) != NULL;
    *(bool *)found = first && last;
    return EAST_THREAD_DONE;
}

static void test_threads(void)
{
    EastThread threads[THREADS];
    bool started[THREADS], found[THREADS] = {false};
    for (int i = 0; i < THREADS; i++) {
        started[i] = east_thread_start(&threads[i], looks_up, &found[i]);
        CHECK(started[i], "thread %d does not start", i);
        /* The others do not wait for one that never comes. */
        if (!started[i]) __atomic_add_fetch(&arrived, 1, __ATOMIC_ACQ_REL);
    }
    for (int i = 0; i < THREADS; i++)
        if (started[i]) east_thread_join(threads[i]);
    for (int i = 0; i < THREADS; i++)
        CHECK(!started[i] || found[i], "thread %d does not find every builtin", i);
    CHECK(!builtin_registry_get(NULL, "NoSuchBuiltin", NULL, 0), "a builtin that there is not");
}

/* ----- calls --------------------------------------------------------------- */

static EvalResult answer(EastValue **args, size_t n, EastType **in, size_t num_in, EastType *out)
{
    (void)n, (void)in, (void)num_in, (void)out;
    return eval_ok(east_integer(args[0]->data.integer + 41));
}

/* Holds `fn`, called with `arg`, to the answer `want`, or to failing with
 * `refusal`. `arg` is let go. */
static void test_call(const char *what, EastValue *fn, EastValue *arg, int64_t want,
                      const char *refusal)
{
    EvalResult r = east_call(fn->data.function.compiled, &arg, 1);
    if (refusal)
        CHECK(r.status != EVAL_OK && r.error_message && strcmp(r.error_message, refusal) == 0,
              "%s: failed with \"%s\", expected \"%s\"", what,
              r.error_message ? r.error_message : "no error", refusal);
    else
        CHECK(r.status == EVAL_OK && r.value->data.integer == want, "%s: %s", what,
              r.error_message ? r.error_message : "another answer");
    if (r.value) east_value_release(r.value);
    eval_result_free(&r);
    east_value_release(arg);
}

static EastValue *again(EastValue *value)
{
    east_value_retain(value);
    return value;
}

/* `fn` as a program's own, which is compiled with a platform. */
static EastValue *compiled_with(EastValue *fn, PlatformRegistry *platform)
{
    if (fn) platform_registry_retain(platform);
    if (fn) fn->data.function.compiled->platform = platform;
    return fn;
}

int main(void)
{
    test_threads();

    east_type_of_type_init();
    EastType *integer[1] = {&east_integer_type};
    EastType *type = east_function_type(integer, 1, &east_integer_type);
    EastType *function[1] = {type};
    EastType *takes = east_function_type(function, 1, &east_integer_type);
    static const char no_answer[] = "Platform function 'answer' is not available: this function "
                                    "was read from stored data, and can only calculate";
    PlatformRegistry *platform = platform_registry_new(), *another = platform_registry_new();
    platform_registry_add_typed(platform, "answer", answer, false, integer, 1, &east_integer_type);

    EastValue *add = east_beast2_decode_full(ADD_ONE, sizeof(ADD_ONE), type);
    EastValue *answers = east_beast2_decode_full(ANSWERS, sizeof(ANSWERS), type);
    EastValue *calls = east_beast2_decode_full(CALLS, sizeof(CALLS), takes);
    EastValue *own_answers =
        compiled_with(east_beast2_decode_full(ANSWERS, sizeof(ANSWERS), type), platform);
    EastValue *own_calls =
        compiled_with(east_beast2_decode_full(CALLS, sizeof(CALLS), takes), platform);
    EastValue *own_lacks =
        compiled_with(east_beast2_decode_full(ANSWERS, sizeof(ANSWERS), type), another);
    EastValue *reads =
        compiled_with(east_beast2_decode_full(NESTED, sizeof(NESTED), type), platform);
    /* Where the thread has a platform, and a registry with no builtin. */
    BuiltinRegistry *none = builtin_registry_new();
    east_set_thread_context(platform, none);
    EastValue *add_beside = east_beast2_decode_full(ADD_ONE, sizeof(ADD_ONE), type);
    EastValue *answers_beside = east_beast2_decode_full(ANSWERS, sizeof(ANSWERS), type);
    east_set_thread_context(NULL, NULL);
    builtin_registry_free(none);
    if (!add || !answers || !calls || !own_answers || !own_calls || !own_lacks || !reads ||
        !add_beside || !answers_beside) {
        fprintf(stderr, "FAIL: a function does not decode\n");
        return 1;
    }

    test_call("a function from an input", add, east_integer(1), 2, NULL);
    test_call("one decoded beside a registry with no builtin", add_beside, east_integer(1), 2,
              NULL);
    test_call("one that calls a platform function", answers, east_integer(1), 0, no_answer);
    test_call("one decoded beside a platform", answers_beside, east_integer(1), 0, no_answer);
    test_call("a program that calls one", own_calls, again(add), 2, NULL);
    test_call("a program that calls one that calls a platform function", own_calls, again(answers),
              0, no_answer);
    test_call("a program that reads one itself", reads, east_integer(1), 0, no_answer);
    test_call("one that calls a program's", calls, again(own_answers), 42, NULL);
    test_call("a program whose platform has none of the name", own_lacks, east_integer(1), 0,
              "Unknown platform function: answer");

    east_value_release(answers_beside);
    east_value_release(add_beside);
    east_value_release(reads);
    east_value_release(own_lacks);
    east_value_release(own_calls);
    east_value_release(own_answers);
    east_value_release(calls);
    east_value_release(answers);
    east_value_release(add);
    platform_registry_release(another);
    platform_registry_release(platform);
    east_type_release(takes);
    east_type_release(type);
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("function input gate: PASS\n");
    return 0;
}
