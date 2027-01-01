/*
 * The language's builtins, which the first lookup that asks for them makes, are
 * made whole or not at all. A call of a function from an input that runs out of
 * memory on the way fails with "out of memory", and the next call is right and
 * finds every builtin.
 *
 * The first call of a process is made with one allocation refused, in a process
 * of its own for each allocation that it makes; and again with every later one
 * refused too, when there may be no memory for the words either.
 *
 * The allocations are refused through the linker's --wrap of the allocators
 * (CMakeLists.txt), so this gate builds where the GNU linker does. Run under
 * ASan/LSan it also holds every failure path to what it allocated.
 */
#include <east/arena.h>
#include <east/east.h>
#include <east/type_of_type.h>

#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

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

/* ----- refusing allocations ------------------------------------------------ */

void *__real_malloc(size_t size);
void *__real_calloc(size_t count, size_t size);
void *__real_realloc(void *ptr, size_t size);
char *__real_strdup(const char *text);

/* The allocations still to go before the one refused, -1 when none is; whether
 * every later one is refused too; and whether one has been. */
static long countdown = -1;
static bool for_good;
static bool refused;

static bool refuse_this_one(void)
{
    if (countdown < 0) return false;
    if (countdown > 0) {
        countdown--;
        return false;
    }
    if (!for_good) countdown = -1;
    refused = true;
    return true;
}
void *__wrap_malloc(size_t size)
{
    return refuse_this_one() ? NULL : __real_malloc(size);
}
void *__wrap_calloc(size_t count, size_t size)
{
    return refuse_this_one() ? NULL : __real_calloc(count, size);
}
void *__wrap_realloc(void *ptr, size_t size)
{
    return refuse_this_one() ? NULL : __real_realloc(ptr, size);
}
char *__wrap_strdup(const char *text)
{
    return refuse_this_one() ? NULL : __real_strdup(text);
}

/* ----- the calls ----------------------------------------------------------- */

/* Calls `add`, x + 1, with 1. Its answer is right, or it fails for want of
 * memory and says so. Returns whether it answered. */
static bool test_call(EastValue *add, const char *what, long allocation)
{
    EastValue *one = east_integer(1);
    countdown = allocation;
    EvalResult r = east_call(add->data.function.compiled, &one, 1);
    countdown = -1;
    bool answered = r.status == EVAL_OK;
    if (answered)
        CHECK(r.value->data.integer == 2, "%s, allocation %ld: another answer", what, allocation);
    else
        CHECK(refused &&
                  (r.error_message ? strncmp(r.error_message, "out of memory", 13) == 0 : for_good),
              "%s, allocation %ld: failed with \"%s\"", what, allocation,
              r.error_message ? r.error_message : "no words");
    if (r.value) east_value_release(r.value);
    eval_result_free(&r);
    east_value_release(one);
    return answered;
}

/* Every builtin that a registry of all of them holds is the language's. */
static void test_builtins(long allocation)
{
    size_t declared = 0, compared = 0;
    const EastBuiltinArity *names = east_builtin_arities(&declared);
    BuiltinRegistry *all = builtin_registry_new();
    east_register_all_builtins(all);
    EastType *integers[4] = {&east_integer_type, &east_integer_type, &east_integer_type,
                             &east_integer_type};
    for (size_t i = 0; i < declared; i++) {
        if (!hashmap_has(all->factories, names[i].name)) continue;
        bool held = builtin_registry_get(all, names[i].name, integers, 4) != NULL;
        CHECK((builtin_registry_get(NULL, names[i].name, integers, 4) != NULL) == held,
              "allocation %ld refused: %s is not as a registry of all of them holds it", allocation,
              names[i].name);
        compared += held;
    }
    CHECK(compared > 100, "%zu builtins compared", compared);
    builtin_registry_free(all);
}

/* How a process ends in which every check held and one allocation was refused,
 * and in which none was left to refuse. */
#define REFUSED 0
#define NONE_LEFT 3

int main(void)
{
    east_type_of_type_init();
    EastType *integer[1] = {&east_integer_type};
    EastType *type = east_function_type(integer, 1, &east_integer_type);
    EastValue *add = east_beast2_decode_full(ADD_ONE, sizeof(ADD_ONE), type);
    if (!add) {
        fprintf(stderr, "FAIL: the function does not decode\n");
        return 1;
    }

    long allocations[2] = {0, 0};
    for (int every_later_one = 0; every_later_one < 2; every_later_one++) {
        for_good = every_later_one;
        int status = REFUSED;
        while (status == REFUSED) {
            long allocation = allocations[every_later_one];
            pid_t pid = fork();
            if (pid == 0) {
                failures = 0;
                test_call(add, for_good ? "memory gone" : "one refused", allocation);
                /* What was refused as that call told how it failed is not the
                 * next one's. */
                (void)east_memory_take_refusal();
                CHECK(test_call(add, "the call after", -1), "allocation %ld: no answer after",
                      allocation);
                test_builtins(allocation);
                east_value_release(add);
                east_type_release(type);
                return failures > 0 ? 1 : refused ? REFUSED : NONE_LEFT;
            }
            if (pid < 0 || waitpid(pid, &status, 0) != pid) {
                fprintf(stderr, "FAIL: no process for allocation %ld\n", allocation);
                return 1;
            }
            status = WIFEXITED(status) ? WEXITSTATUS(status) : 1;
            CHECK(status == REFUSED || status == NONE_LEFT, "allocation %ld", allocation);
            allocations[every_later_one] += status == REFUSED;
        }
        CHECK(allocations[every_later_one] > 200,
              "%ld allocations refused, fewer than the builtins take",
              allocations[every_later_one]);
    }

    east_value_release(add);
    east_type_release(type);
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("builtins out of memory gate: PASS (%ld allocations refused, then %ld)\n",
           allocations[0], allocations[1]);
    return 0;
}
