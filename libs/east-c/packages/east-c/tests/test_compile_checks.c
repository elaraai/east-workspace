/*
 * Compile checks gate.
 *
 * What the evaluator relies on and never checks per call is checked once,
 * when a program is compiled — and when a closure decoded from data is first
 * called, which is where it is compiled. Pins:
 *
 *   1. a Builtin node with a number of arguments other than its builtin
 *      takes is a compile error in the TypeScript analyzer's words; the
 *      table it is checked against (generated from builtins.ts) is sorted,
 *      and names exactly the builtins east-c registers, but those east-c
 *      alone has;
 *   2. the same holds for a closure compiled on its first call, for a
 *      Builtin node and for a Platform node whose registration carries a
 *      signature — the call fails instead of a builtin or platform function
 *      reading arguments it was never handed;
 *   3. a Function node whose type is no function type, and a NULL program,
 *      are refused by the compile;
 *   4. a Variant node whose case its type does not have fails when it runs,
 *      in TypeScript's words, rather than yielding nothing;
 *   5. a paged for-loop whose later segment does not decode fails and lets
 *      go of the frame its last element was bound in (the slab's live count);
 *   6. a builtin that answers no value and posts no reason fails the call,
 *      rather than reading as a Null it never made;
 *   7. the builtins east-c alone has, which the table cannot check, check the
 *      number of arguments they are handed themselves, in the analyzer's
 *      words; StringPrintError keeps a message past a NUL in it.
 *
 * Run under ASan/LSan (run_leak_check.sh's build-asan configuration).
 */
#include <east/east.h>
#include <east/compiler.h>
#include <east/env.h>
#include <east/ir.h>
#include <east/type_of_type.h>
#include <east/value_slab.h>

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

#define INT "{\"type\":\"Integer\",\"value\":null}"
#define NULL_T "{\"type\":\"Null\",\"value\":null}"
#define FN_INT_INT "{\"type\":\"Function\",\"value\":{\"inputs\":[" INT "],\"output\":" INT "}}"
#define VAR_X                                                                                      \
    "{\"type\":\"Variable\",\"value\":{\"type\":" INT ",\"loc_id\":\"0\",\"name\":\"x\","          \
    "\"mutable\":false,\"captured\":false}}"
#define LIT(n)                                                                                     \
    "{\"type\":\"Value\",\"value\":{\"type\":" INT ",\"loc_id\":\"0\",\"value\":{\"type\":"        \
    "\"Integer\",\"value\":\"" n "\"}}}"
#define BUILTIN(name, args)                                                                        \
    "{\"type\":\"Builtin\",\"value\":{\"type\":" INT ",\"loc_id\":\"0\",\"builtin\":\"" name       \
    "\",\"type_parameters\":[],\"arguments\":[" args "]}}"
#define PLATFORM(name, args)                                                                       \
    "{\"type\":\"Platform\",\"value\":{\"type\":" INT ",\"loc_id\":\"0\",\"name\":\"" name         \
    "\",\"type_parameters\":[],\"arguments\":[" args "],\"async\":false,\"optional\":false}}"
/* (x: Integer) -> Integer { body } */
#define FN_X(body)                                                                                 \
    "{\"type\":\"Function\",\"value\":{\"type\":" FN_INT_INT ",\"loc_id\":\"0\",\"captures\":[],"  \
    "\"parameters\":[" VAR_X "],\"body\":" body "}}"

/* The builtins east-c registers beyond builtins.ts: no TypeScript row, so no
 * entry in the generated table. ArraySortDefault is the keyless sort east-py
 * emits; StringPrintError no builder emits. */
static const char *const EAST_C_ONLY[] = {"ArraySortDefault", "StringPrintError"};
#define EAST_C_ONLY_COUNT (sizeof(EAST_C_ONLY) / sizeof(EAST_C_ONLY[0]))

static IRNode *load(const char *json)
{
    EastValue *v = east_json_decode(json, east_ir_type);
    CHECK(v != NULL, "IR JSON does not decode: %.80s", json);
    if (!v) return NULL;
    IRNode *ir = east_ir_from_value(v);
    CHECK(ir != NULL, "IR does not load: %.80s", json);
    east_value_release(v);
    return ir;
}

/* Compiles `json`; the compile error, or NULL when it compiled (caller frees). */
static char *compile_error(const char *json, PlatformRegistry *platform, BuiltinRegistry *builtins)
{
    IRNode *ir = load(json);
    if (!ir) return strdup("(did not load)");
    char *err = NULL;
    EastCompiledFn *fn = east_compile_fn(ir, platform, builtins, &err);
    if (fn) east_compiled_fn_free(fn);
    ir_node_release(ir);
    return err;
}

static bool in_table(const EastBuiltinArity *table, size_t count, const char *name)
{
    for (size_t i = 0; i < count; i++)
        if (strcmp(table[i].name, name) == 0) return true;
    return false;
}

static bool east_c_only(const char *name)
{
    for (size_t i = 0; i < EAST_C_ONLY_COUNT; i++)
        if (strcmp(EAST_C_ONLY[i], name) == 0) return true;
    return false;
}

typedef struct {
    const EastBuiltinArity *table;
    size_t count;
} TableCtx;

static void registered_has_entry(const char *name, void *value, void *ctx)
{
    (void)value;
    TableCtx *t = ctx;
    CHECK(in_table(t->table, t->count, name) || east_c_only(name),
          "east-c registers builtin %s, which builtins.ts does not declare", name);
}

static void test_builtin_arity(BuiltinRegistry *builtins)
{
    size_t count = 0;
    const EastBuiltinArity *table = east_builtin_arities(&count);
    CHECK(table && count > 0, "no builtin table");
    for (size_t i = 1; i < count; i++)
        CHECK(strcmp(table[i - 1].name, table[i].name) < 0, "table not sorted at %s",
              table[i].name);
    for (size_t i = 0; i < count; i++)
        CHECK(hashmap_has(builtins->factories, table[i].name),
              "builtins.ts declares %s, which east-c does not register", table[i].name);
    TableCtx ctx = {table, count};
    hashmap_iter(builtins->factories, registered_has_entry, &ctx);
    for (size_t i = 0; i < EAST_C_ONLY_COUNT; i++)
        CHECK(hashmap_has(builtins->factories, EAST_C_ONLY[i]) &&
                  !in_table(table, count, EAST_C_ONLY[i]),
              "%s is no longer an east-c-only builtin: update the list", EAST_C_ONLY[i]);

    char *err = compile_error(FN_X(BUILTIN("IntegerAdd", VAR_X)), NULL, builtins);
    CHECK(err && strcmp(err, "Builtin function 'IntegerAdd' expects 2 arguments, but got 1 at "
                             "an unknown location") == 0,
          "IntegerAdd of one argument: %s", err ? err : "compiled");
    free(err);

    err = compile_error(FN_X(BUILTIN("IntegerAdd", VAR_X "," VAR_X "," VAR_X)), NULL, builtins);
    CHECK(err && strstr(err, "expects 2 arguments, but got 3"), "IntegerAdd of three: %s",
          err ? err : "compiled");
    free(err);

    err = compile_error(FN_X(BUILTIN("IntegerAdd", VAR_X "," LIT("1"))), NULL, builtins);
    CHECK(err == NULL, "IntegerAdd of two was refused: %s", err);
    free(err);
}

/* A closure as a decoder builds one: its IR held as a value, compiled on its
 * first call (compiler.c, east_compile_lazy). */
static EastCompiledFn *decoded_closure(const char *json, PlatformRegistry *platform,
                                       BuiltinRegistry *builtins)
{
    EastValue *v = east_json_decode(json, east_ir_type);
    CHECK(v != NULL, "IR JSON does not decode");
    if (!v) return NULL;
    EastCompiledFn *fn = calloc(1, sizeof(EastCompiledFn));
    fn->source_ir = v;
    fn->captures = env_new(NULL);
    fn->num_params = 1;
    fn->param_names = calloc(1, sizeof(char *));
    fn->param_names[0] = strdup("x");
    fn->builtins = builtins;
    fn->platform = platform;
    if (platform) platform_registry_retain(platform);
    return fn;
}

/* Reads both arguments a two-argument signature promises. */
static EvalResult plat_pair(EastValue **args, size_t num_args, EastType **input_types,
                            size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    (void)input_types;
    (void)num_input_types;
    (void)output_type;
    return eval_ok(east_integer(args[0]->data.integer + args[1]->data.integer));
}

static void test_decoded_closures(BuiltinRegistry *builtins)
{
    EastValue *one = east_integer(1);

    EastCompiledFn *fn = decoded_closure(FN_X(BUILTIN("IntegerAdd", VAR_X)), NULL, builtins);
    if (fn) {
        EvalResult r = east_call(fn, &one, 1);
        CHECK(r.status == EVAL_ERROR && r.error_message &&
                  strstr(r.error_message, "expects 2 arguments, but got 1"),
              "a decoded closure ran IntegerAdd of one argument (status %d, %s)", (int)r.status,
              r.error_message ? r.error_message : "");
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
        east_compiled_fn_free(fn);
    }

    PlatformRegistry *platform = platform_registry_new();
    platform_registry_add_typed(platform, "test.pair", plat_pair, false,
                                (EastType *[]){&east_integer_type, &east_integer_type}, 2,
                                &east_integer_type);
    fn = decoded_closure(FN_X(PLATFORM("test.pair", VAR_X)), platform, builtins);
    if (fn) {
        EvalResult r = east_call(fn, &one, 1);
        CHECK(r.status == EVAL_ERROR && r.error_message &&
                  strstr(r.error_message,
                         "Platform function 'test.pair' expects 2 arguments but got 1"),
              "a decoded closure ran test.pair with one argument (status %d, %s)", (int)r.status,
              r.error_message ? r.error_message : "");
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
        east_compiled_fn_free(fn);
    }
    /* The same closure with both arguments runs. */
    fn = decoded_closure(FN_X(PLATFORM("test.pair", VAR_X "," VAR_X)), platform, builtins);
    if (fn) {
        EvalResult r = east_call(fn, &one, 1);
        CHECK(r.status == EVAL_OK && r.value && r.value->data.integer == 2,
              "test.pair(x, x) did not run: %s", r.error_message ? r.error_message : "");
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
        east_compiled_fn_free(fn);
    }
    platform_registry_release(platform);
    east_value_release(one);
}

static void test_refused_programs(BuiltinRegistry *builtins)
{
    /* A Function node typed Integer: readers of a compiled function's type
     * read it as a function type. */
    char *err =
        compile_error("{\"type\":\"Function\",\"value\":{\"type\":" INT
                      ",\"loc_id\":\"0\",\"captures\":[],\"parameters\":[],\"body\":" LIT("1") "}}",
                      NULL, builtins);
    CHECK(err && strncmp(err, "Expected Function type, got ", 28) == 0,
          "a Function node typed Integer: %s", err ? err : "compiled");
    free(err);

    /* A nested Function node typed Integer, refused by the walk. */
    err = compile_error(
        FN_X("{\"type\":\"Function\",\"value\":{\"type\":" INT
             ",\"loc_id\":\"0\",\"captures\":[],\"parameters\":[],\"body\":" LIT("1") "}}"),
        NULL, builtins);
    CHECK(err && strncmp(err, "Expected Function type, got ", 28) == 0,
          "a nested Function node typed Integer: %s", err ? err : "compiled");
    free(err);

    err = NULL;
    EastCompiledFn *fn = east_compile_checked(NULL, NULL, builtins, &err);
    CHECK(fn == NULL && err != NULL, "a NULL program compiled");
    free(err);
}

static void test_variant_case(BuiltinRegistry *builtins)
{
#define VARIANT_A "{\"type\":\"Variant\",\"value\":[{\"name\":\"a\",\"type\":" NULL_T "}]}"
    IRNode *ir = load(
        "{\"type\":\"Function\",\"value\":{\"type\":{\"type\":\"Function\",\"value\":{\"inputs\":[]"
        ",\"output\":" VARIANT_A "}},\"loc_id\":\"0\",\"captures\":[],\"parameters\":[],"
        "\"body\":{\"type\":\"Variant\",\"value\":{\"type\":" VARIANT_A ",\"loc_id\":\"0\","
        "\"case\":\"b\",\"value\":{\"type\":\"Value\",\"value\":{\"type\":" NULL_T
        ",\"loc_id\":\"0\",\"value\":{\"type\":\"Null\",\"value\":null}}}}}}}");
#undef VARIANT_A
    if (!ir) return;
    char *err = NULL;
    EastCompiledFn *fn = east_compile_fn(ir, NULL, builtins, &err);
    CHECK(fn != NULL, "compile failed: %s", err ? err : "");
    free(err);
    if (fn) {
        EvalResult r = east_call(fn, NULL, 0);
        CHECK(r.status == EVAL_ERROR && r.error_message &&
                  strcmp(r.error_message, "Variant type does not have case b") == 0,
              "a variant of a case its type lacks: status %d, %s", (int)r.status,
              r.error_message ? r.error_message : "(no message)");
        if (r.status == EVAL_OK) east_value_release(r.value);
        eval_result_free(&r);
        east_compiled_fn_free(fn);
    }
    ir_node_release(ir);
}

/* An unsigned LEB128 varint at data[*at], as beast2 writes them. */
static uint64_t read_varint(const uint8_t *data, size_t *at)
{
    uint64_t v = 0;
    for (int shift = 0; shift < 64; shift += 7) {
        uint8_t b = data[(*at)++];
        v |= (uint64_t)(b & 0x7f) << shift;
        if (!(b & 0x80)) break;
    }
    return v;
}

/* Array<Integer> 0..15 as two segments of eight, uncompressed and indexed,
 * with the second segment's frame given a codec no reader has (2, zstd,
 * reserved): it does not decode, and nothing before it changes. */
static uint8_t *two_segments_second_bad(size_t *len_out)
{
    EastType *at = east_array_type(&east_integer_type);
    Beast2StreamWriter *w = east_beast2_writer_new(at, EAST_BEAST2_CODEC_NONE, true, true);
    for (int s = 0; s < 2; s++) {
        EastValue *batch = east_array_new(&east_integer_type);
        for (int i = 0; i < 8; i++) {
            EastValue *v = east_integer(s * 8 + i);
            east_array_push(batch, v);
            east_value_release(v);
        }
        CHECK(east_beast2_writer_write(w, batch), "segment %d not written", s);
        east_value_release(batch);
    }
    CHECK(east_beast2_writer_finish(w), "writer did not finish");
    ByteBuffer *buf = east_beast2_writer_take(w);
    east_beast2_writer_free(w);
    if (!buf) return NULL;
    uint8_t *data = malloc(buf->len);
    memcpy(data, buf->data, buf->len);
    *len_out = buf->len;
    byte_buffer_free(buf);

    /* The footer's u64-LE index offset; the index: flags, count, then each
     * segment's frame offset as a delta from the one before. */
    size_t footer = *len_out - 16;
    uint64_t index = 0;
    for (int b = 7; b >= 0; b--)
        index = (index << 8) | data[footer + (size_t)b];
    size_t pos = (size_t)index;
    (void)read_varint(data, &pos); /* flags */
    uint64_t segments = read_varint(data, &pos);
    CHECK(segments == 2, "expected 2 segments, got %llu", (unsigned long long)segments);
    uint64_t offset = read_varint(data, &pos);
    (void)read_varint(data, &pos); /* the first segment's element count */
    offset += read_varint(data, &pos);
    CHECK(data[offset] == 0, "the second segment's frame is not codec 0");
    data[offset] = 2;
    return data;
}

static void test_paged_loop_failed_segment(void)
{
    size_t len = 0;
    uint8_t *data = two_segments_second_bad(&len);
    if (!data) return;
    EastType *at = east_array_type(&east_integer_type);
    EastValue *paged = east_beast2_open_paged(data, len, at);
    CHECK(paged && paged->kind == EAST_VAL_PAGED, "the blob does not open paged");
    if (!paged) return;

    /* for (x, i) in xs { null } */
    IRNode *xs = ir_variable(at, "xs", false, false);
    IRNode *body = ir_value(&east_null_type, east_null());
    IRNode *loop = ir_for_array(&east_null_type, "x", "i", xs, body, NULL);
    Environment *env = env_new(NULL);
    env_set(env, "xs", paged);

    size_t before = east_value_slab_stats().live;
    EvalResult r = eval_ir(loop, env, NULL, NULL);
    CHECK(r.status == EVAL_ERROR, "a loop over a segment that does not decode succeeded");
    if (r.status == EVAL_OK) east_value_release(r.value);
    eval_result_free(&r);
    free(east_builtin_get_error());
    size_t after = east_value_slab_stats().live;
    CHECK(after == before, "the failed loop left %zu values bound", after - before);

    env_release(env);
    ir_node_release(loop);
    ir_node_release(body);
    ir_node_release(xs);
    east_value_release(paged);
}

/* Compiles and calls `json` with x = 1: the call's error, or NULL when it
 * answered a value (caller frees). */
static char *run_error(const char *json, BuiltinRegistry *builtins)
{
    IRNode *ir = load(json);
    if (!ir) return strdup("(did not load)");
    char *err = NULL;
    EastCompiledFn *fn = east_compile_fn(ir, NULL, builtins, &err);
    char *out = NULL;
    if (!fn) {
        out = err ? err : strdup("(did not compile)");
    } else {
        EastValue *one = east_integer(1);
        EvalResult r = east_call(fn, &one, 1);
        if (r.status == EVAL_OK)
            east_value_release(r.value);
        else
            out = strdup(r.error_message ? r.error_message : "(no message)");
        eval_result_free(&r);
        east_value_release(one);
        east_compiled_fn_free(fn);
    }
    ir_node_release(ir);
    return out;
}

/* A builtin that answers no value and posts no reason. */
static EastValue *silent_impl(EastValue **args, size_t n)
{
    (void)args;
    (void)n;
    return NULL;
}

static BuiltinImpl silent_factory(EastType **tp, size_t ntp)
{
    (void)tp;
    (void)ntp;
    return silent_impl;
}

static void test_silent_builtin(void)
{
    /* Its own registry: the table check above holds the full one to
     * builtins.ts. */
    BuiltinRegistry *own = builtin_registry_new();
    builtin_registry_register(own, "Silent", silent_factory);
    char *err = run_error(FN_X(BUILTIN("Silent", "")), own);
    CHECK(err && strcmp(err, "Builtin function 'Silent' returned no value") == 0,
          "a builtin that answers nothing: %s", err ? err : "answered a value");
    free(err);
    builtin_registry_free(own);
}

static void test_east_c_only_counts(BuiltinRegistry *builtins)
{
    /* A Builtin node of another count compiles (no table row), and the call
     * fails rather than reading an argument it was never handed. */
    char *err = run_error(FN_X(BUILTIN("ArraySortDefault", "")), builtins);
    CHECK(err && strcmp(err,
                        "Builtin function 'ArraySortDefault' expects 1 arguments, but got 0") == 0,
          "ArraySortDefault of no argument: %s", err ? err : "answered a value");
    free(err);
    err = run_error(FN_X(BUILTIN("StringPrintError", "")), builtins);
    CHECK(err && strcmp(err,
                        "Builtin function 'StringPrintError' expects 2 arguments, but got 0") == 0,
          "StringPrintError of no argument: %s", err ? err : "answered a value");
    free(err);
    err = run_error(FN_X(BUILTIN("StringPrintError", VAR_X)), builtins);
    CHECK(err && strcmp(err,
                        "Builtin function 'StringPrintError' expects 2 arguments, but got 1") == 0,
          "StringPrintError of one argument: %s", err ? err : "answered a value");
    free(err);

    /* Handed what they take, they answer. */
    BuiltinImpl sort_default = builtin_registry_get(builtins, "ArraySortDefault", NULL, 0);
    EastValue *arr = east_array_new(&east_integer_type);
    for (int64_t i = 0; i < 3; i++) {
        EastValue *v = east_integer((int64_t[]){3, 1, 2}[i]);
        east_array_push(arr, v);
        east_value_release(v);
    }
    EastValue *sorted = sort_default ? sort_default(&arr, 1) : NULL;
    CHECK(sorted && east_array_len(sorted) == 3 && east_array_get(sorted, 0)->data.integer == 1 &&
              east_array_get(sorted, 1)->data.integer == 2 &&
              east_array_get(sorted, 2)->data.integer == 3,
          "ArraySortDefault [3, 1, 2] is not [1, 2, 3]");
    CHECK(east_array_get(arr, 0)->data.integer == 3, "ArraySortDefault changed its argument");
    if (sorted) east_value_release(sorted);
    east_value_release(arr);

    BuiltinImpl print_error = builtin_registry_get(builtins, "StringPrintError", NULL, 0);
    EastValue *msg = east_string_len("a\0b", 3);
    EastValue *stack = east_array_new(&east_null_type);
    EastValue *pargs[] = {msg, stack};
    EastValue *text = print_error ? print_error(pargs, 2) : NULL;
    CHECK(text && text->data.string.len == 10 &&
              memcmp(text->data.string.data, "Error: a\0b", 10) == 0,
          "StringPrintError cut the message at its NUL (%zu bytes)",
          text ? text->data.string.len : 0);
    if (text) east_value_release(text);
    east_value_release(msg);
    east_value_release(stack);
}

int main(void)
{
    east_type_of_type_init();
    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);

    test_builtin_arity(builtins);
    test_decoded_closures(builtins);
    test_refused_programs(builtins);
    test_variant_case(builtins);
    test_paged_loop_failed_segment();
    test_silent_builtin();
    test_east_c_only_counts(builtins);

    builtin_registry_free(builtins);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_compile_checks: OK\n");
    return 0;
}
