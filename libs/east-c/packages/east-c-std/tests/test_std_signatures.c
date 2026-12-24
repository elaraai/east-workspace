/*
 * Standard platform signatures gate.
 *
 * Every function east_std_register_all registers carries the signature the
 * Node platform declares for it, so the compile checks each call of it — the
 * number and types of its arguments and its output — once, before the program
 * runs. A function registered without one fails here. The only exceptions are
 * the generics, which are called with a type parameter and which the registry
 * can hold no signature for; they are listed by name, so a new one fails too.
 *
 * Then the check itself: calls with too few arguments, or arguments of
 * another type, are refused at compile; and the generics, whose calls the
 * compile cannot check, refuse them when they are made.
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

/* Every concrete function and the number of arguments Node declares for it. */
static const struct {
    const char *name;
    size_t num_args;
} CONCRETE[] = {
    {"console_log", 1},
    {"console_error", 1},
    {"console_write", 1},
    {"env_get", 1},
    {"fs_read_file", 1},
    {"fs_write_file", 2},
    {"fs_append_file", 2},
    {"fs_delete_file", 1},
    {"fs_exists", 1},
    {"fs_is_file", 1},
    {"fs_is_directory", 1},
    {"fs_create_directory", 1},
    {"fs_read_directory", 1},
    {"fs_read_file_bytes", 1},
    {"fs_write_file_bytes", 2},
    {"json_open", 2},
    {"json_open_text", 2},
    {"json_more", 1},
    {"json_close", 1},
    {"csv_open", 2},
    {"csv_open_text", 2},
    {"csv_more", 1},
    {"csv_close", 1},
    {"path_join", 1},
    {"path_resolve", 1},
    {"path_dirname", 1},
    {"path_basename", 1},
    {"path_extname", 1},
    {"crypto_random_bytes", 1},
    {"crypto_hash_sha256", 1},
    {"crypto_hash_sha256_bytes", 1},
    {"crypto_uuid", 0},
    {"time_now", 0},
    {"time_sleep", 1},
    {"time_get_timezone_offset", 2},
    {"random_seed", 1},
    {"random_uniform", 0},
    {"random_normal", 0},
    {"random_range", 2},
    {"random_exponential", 1},
    {"random_weibull", 1},
    {"random_pareto", 1},
    {"random_log_normal", 2},
    {"random_irwin_hall", 1},
    {"random_bates", 1},
    {"random_bernoulli", 1},
    {"random_binomial", 2},
    {"random_geometric", 1},
    {"random_poisson", 1},
    {"fetch_get", 1},
    {"fetch_get_bytes", 1},
    {"fetch_post", 2},
    {"fetch_request", 1},
    {"testPass", 0},
    {"testFail", 1},
    {"test", 2},
    {"describe", 2},
};
#define NUM_CONCRETE (sizeof CONCRETE / sizeof CONCRETE[0])

/* The generics: called with a type parameter T, which all but json_schema give
 * back a value of. */
static const char *const GENERIC[] = {"fs_open_beast",   "json_next",   "json_value",
                                      "json_value_text", "json_schema", "csv_next"};
#define NUM_GENERIC (sizeof GENERIC / sizeof GENERIC[0])

typedef struct {
    size_t seen;
} Walk;

static void check_concrete(const char *name, void *value, void *ctx)
{
    PlatformFunction *pf = value;
    Walk *walk = ctx;
    walk->seen++;
    CHECK(pf->output_type != NULL, "%s is registered without a signature", name);
    for (size_t i = 0; i < NUM_CONCRETE; i++) {
        if (strcmp(CONCRETE[i].name, name) != 0) continue;
        CHECK(pf->num_input_types == CONCRETE[i].num_args,
              "%s takes %zu arguments in its signature, not %zu", name, pf->num_input_types,
              CONCRETE[i].num_args);
        return;
    }
    CHECK(false, "%s is registered but not listed here", name);
}

static void check_generic(const char *name, void *value, void *ctx)
{
    (void)value;
    Walk *walk = ctx;
    walk->seen++;
    bool listed = false;
    for (size_t i = 0; i < NUM_GENERIC; i++)
        listed = listed || strcmp(GENERIC[i], name) == 0;
    CHECK(listed, "%s is registered as a generic, with no signature", name);
}

static void test_every_function_has_a_signature(void)
{
    PlatformRegistry *reg = platform_registry_new();
    east_std_register_all(reg);
    Walk concrete = {0}, generic = {0};
    hashmap_iter(reg->functions, check_concrete, &concrete);
    hashmap_iter(reg->generic_functions, check_generic, &generic);
    CHECK(concrete.seen == NUM_CONCRETE, "%zu concrete functions registered, %zu listed",
          concrete.seen, (size_t)NUM_CONCRETE);
    CHECK(generic.seen == NUM_GENERIC, "%zu generics registered, %zu listed", generic.seen,
          (size_t)NUM_GENERIC);
    platform_registry_release(reg);
}

/* The compile's refusal of a Function () -> `out` whose body calls platform
 * function `name` with `args`, or NULL when it compiled. Allocated. */
static char *compile_call(PlatformRegistry *platform, BuiltinRegistry *builtins, const char *name,
                          IRNode **args, size_t num_args, EastType *out)
{
    IRNode *call = ir_platform(out, name, NULL, 0, args, num_args, false, false);
    IRNode *fn =
        call ? ir_function(east_function_type(NULL, 0, out), NULL, 0, NULL, 0, call) : NULL;
    char *err = NULL;
    EastCompiledFn *compiled = fn ? east_compile_fn(fn, platform, builtins, &err) : NULL;
    if (compiled) east_compiled_fn_free(compiled);
    /* The builders retain what they are given: each node is released here. */
    if (fn) ir_node_release(fn);
    if (call) ir_node_release(call);
    for (size_t i = 0; i < num_args; i++)
        ir_node_release(args[i]);
    return err;
}

static IRNode *literal(EastType *type, EastValue *value)
{
    IRNode *node = ir_value(type, value);
    east_value_release(value);
    return node;
}

static void test_calls_are_checked(void)
{
    PlatformRegistry *platform = platform_registry_new();
    east_std_register_all(platform);
    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);

    /* console_log with no argument */
    char *err = compile_call(platform, builtins, "console_log", NULL, 0, &east_null_type);
    CHECK(err && strstr(err, "Platform function 'console_log' expects 1 arguments but got 0"),
          "console_log(): %s", err ? err : "compiled");
    free(err);

    /* console_log with an Integer */
    IRNode *one[] = {literal(&east_integer_type, east_integer(7))};
    err = compile_call(platform, builtins, "console_log", one, 1, &east_null_type);
    CHECK(err && strstr(err, "argument 1 requires exact type match"), "console_log(7): %s",
          err ? err : "compiled");
    free(err);

    /* fs_write_file with a Float for its content */
    IRNode *path_float[] = {literal(&east_string_type, east_string("x")),
                            literal(&east_float_type, east_float(1.5))};
    err = compile_call(platform, builtins, "fs_write_file", path_float, 2, &east_null_type);
    CHECK(err && strstr(err, "argument 2 requires exact type match"), "fs_write_file: %s",
          err ? err : "compiled");
    free(err);

    /* fetch_post with one argument */
    IRNode *url[] = {literal(&east_string_type, east_string("http://127.0.0.1/"))};
    err = compile_call(platform, builtins, "fetch_post", url, 1, &east_string_type);
    CHECK(err && strstr(err, "expects 2 arguments but got 1"), "fetch_post(url): %s",
          err ? err : "compiled");
    free(err);

    /* random_range with one argument */
    IRNode *lo[] = {literal(&east_integer_type, east_integer(1))};
    err = compile_call(platform, builtins, "random_range", lo, 1, &east_integer_type);
    CHECK(err && strstr(err, "expects 2 arguments but got 1"), "random_range(1): %s",
          err ? err : "compiled");
    free(err);

    /* test with a name and no body */
    IRNode *name[] = {literal(&east_string_type, east_string("t"))};
    err = compile_call(platform, builtins, "test", name, 1, &east_null_type);
    CHECK(err && strstr(err, "expects 2 arguments but got 1"), "test(name): %s",
          err ? err : "compiled");
    free(err);

    /* time_get_timezone_offset with a Blob for its zone */
    IRNode *when_blob[] = {literal(&east_datetime_type, east_datetime(0)),
                           literal(&east_blob_type, east_blob((const uint8_t *)"UTC", 3))};
    err = compile_call(platform, builtins, "time_get_timezone_offset", when_blob, 2,
                       &east_integer_type);
    CHECK(err && strstr(err, "argument 2 requires exact type match"),
          "time_get_timezone_offset: %s", err ? err : "compiled");
    free(err);

    /* A call that matches its signature compiles. */
    IRNode *text[] = {literal(&east_string_type, east_string("hello"))};
    err = compile_call(platform, builtins, "crypto_hash_sha256", text, 1, &east_string_type);
    CHECK(err == NULL, "crypto_hash_sha256(\"hello\") was refused: %s", err ? err : "");
    free(err);

    builtin_registry_free(builtins);
    platform_registry_release(platform);
}

/* Each generic, called with no arguments, with one too many, and with an
 * Integer where it reads a String, refuses the call with its message. */
static void test_generics_check_their_arguments(void)
{
    PlatformRegistry *reg = platform_registry_new();
    east_std_register_all(reg);
    static const struct {
        const char *name;
        size_t num_args;
    } generics[] = {{"fs_open_beast", 1},   {"json_next", 1},   {"json_value", 2},
                    {"json_value_text", 2}, {"json_schema", 1}, {"csv_next", 1}};
    EastType *row = east_array_type(&east_integer_type);
    for (size_t g = 0; g < sizeof generics / sizeof generics[0]; g++) {
        const char *name = generics[g].name;
        GenericPlatformFunction *gpf = hashmap_get(reg->generic_functions, name);
        PlatformFn fn = gpf ? gpf->factory(&row, 1) : NULL;
        CHECK(fn != NULL, "%s is not registered", name);
        if (!fn) continue;

        EastValue *seven = east_integer(7), *text = east_string("x");
        EastValue *wrong[3] = {seven, seven, seven};
        EastValue *strings[3] = {text, text, text};
        struct {
            const char *what;
            EastValue **args;
            size_t num_args;
        } calls[] = {
            {"no arguments", NULL, 0},
            {"an Integer", wrong, generics[g].num_args},
            {"one argument too many", strings, generics[g].num_args + 1},
        };
        for (size_t c = 0; c < sizeof calls / sizeof calls[0]; c++) {
            EvalResult r = fn(calls[c].args, calls[c].num_args, NULL, 0, row);
            CHECK(r.status == EVAL_ERROR && r.error_message && strstr(r.error_message, name) &&
                      strstr(r.error_message, "takes"),
                  "%s with %s: %s", name, calls[c].what,
                  r.error_message ? r.error_message : "no refusal");
            eval_result_free(&r);
        }
        east_value_release(seven);
        east_value_release(text);
    }
    platform_registry_release(reg);
}

int main(void)
{
    east_type_of_type_init();
    test_every_function_has_a_signature();
    test_calls_are_checked();
    test_generics_check_their_arguments();
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_std_signatures: OK\n");
    return 0;
}
