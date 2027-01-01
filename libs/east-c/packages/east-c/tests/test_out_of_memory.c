/*
 * A program that runs out of memory fails with "out of memory"; it never
 * answers as if what it could not hold had not been there.
 *
 * What a collection cannot grow to take is dropped where it is added, by code
 * with no result to say so in, and most of what builds a collection does not
 * look. So a program that lost an element used to run on, and answer for a
 * shorter list than it made. Each program here answers N, and is run again and
 * again with one allocation refused, a later one each time, until a run needs
 * none refused. Every run must answer N or fail with "out of memory"; the
 * run after a failure, with nothing refused, must answer N; and a platform
 * function is never handed the short list.
 *
 * Nor does an encoder that runs out of memory write other bytes: each gives
 * the value's one encoding, or nothing. e3 names data by its bytes, so the
 * same value in other bytes would be other data.
 *
 * And a patch that runs out of memory never calls another function the same:
 * a change would be dropped, or written over somebody else's (#2165).
 *
 * The allocations are refused through the linker's --wrap of the allocators
 * (CMakeLists.txt), so this gate builds where the GNU linker does. Run under
 * ASan/LSan it also holds every failure path to what it allocated.
 */
#include <east/builtins.h>
#include <east/compiler.h>
#include <east/ir.h>
#include <east/platform.h>
#include <east/serialization.h>
#include <east/type_of_type.h>
#include <east/values.h>

#include <stdarg.h>
#include <stdbool.h>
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

/* ----- refusing one allocation ------------------------------------------ */

void *__real_malloc(size_t size);
void *__real_calloc(size_t count, size_t size);
void *__real_realloc(void *ptr, size_t size);
int __real_posix_memalign(void **out, size_t alignment, size_t size);

/* The allocations of `at_least` bytes or more still to go before the one
 * refused; -1 when none is. */
static long countdown = -1;
static size_t at_least = 1;
/* Whether the allocation was refused since the countdown was set. */
static bool refused;

static bool refuse_this_one(size_t size)
{
    if (countdown < 0 || size < at_least) return false;
    if (countdown-- > 0) return false;
    refused = true;
    return true;
}

void *__wrap_malloc(size_t size)
{
    return refuse_this_one(size) ? NULL : __real_malloc(size);
}

void *__wrap_calloc(size_t count, size_t size)
{
    return refuse_this_one(count * size) ? NULL : __real_calloc(count, size);
}

void *__wrap_realloc(void *ptr, size_t size)
{
    return refuse_this_one(size) ? NULL : __real_realloc(ptr, size);
}

int __wrap_posix_memalign(void **out, size_t alignment, size_t size)
{
    return refuse_this_one(size) ? 12 /* ENOMEM */ : __real_posix_memalign(out, alignment, size);
}

/* ----- the programs ------------------------------------------------------- */

/* Past EAST_SMALL_COLLECTION_MAX many times over, so a Set or a Dict is a tree
 * of many nodes, and an Array has grown many times. */
#define N 3000

/* As many as a program writes out one by one. */
#define WRITTEN 40

#define INT (&east_integer_type)

static EastType *ints, *int_set, *int_dict, *strings, *maybe_int;

/* Each of these takes the nodes it is given: the node it makes holds them. */

static IRNode *integer(int64_t n)
{
    EastValue *v = east_integer(n);
    IRNode *node = ir_value(INT, v);
    east_value_release(v);
    return node;
}

static IRNode *string(const char *text)
{
    EastValue *v = east_string(text);
    IRNode *node = ir_value(&east_string_type, v);
    east_value_release(v);
    return node;
}

static IRNode *var(EastType *type, const char *name)
{
    return ir_variable(type, name, false, false);
}

/* The builtin over `n` nodes, its type parameters `t` Integers. */
static IRNode *builtin(EastType *type, const char *name, size_t t, size_t n, ...)
{
    EastType *type_params[3] = {INT, INT, INT};
    IRNode *args[4];
    va_list ap;
    va_start(ap, n);
    for (size_t i = 0; i < n; i++)
        args[i] = va_arg(ap, IRNode *);
    va_end(ap);
    IRNode *node = ir_builtin(type, name, type_params, t, args, n);
    for (size_t i = 0; i < n; i++)
        ir_node_release(args[i]);
    return node;
}

/* A function of `n` Integers that answers its first. */
static IRNode *first_of(size_t n)
{
    static const char *const names[3] = {"a", "b", "c"};
    EastType *inputs[3] = {INT, INT, INT};
    IRVariable params[3] = {{0}};
    for (size_t i = 0; i < n; i++)
        params[i].name = (char *)names[i];
    EastType *type = east_function_type(inputs, n, INT);
    IRNode *body = var(INT, "a");
    IRNode *node = ir_function(type, NULL, 0, params, n, body);
    ir_node_release(body);
    east_type_release(type);
    return node;
}

/* A function of `n` Integers that answers the one before its first. */
static IRNode *before_first_of(size_t n)
{
    static const char *const names[2] = {"a", "b"};
    EastType *inputs[2] = {INT, INT};
    IRVariable params[2] = {{0}};
    for (size_t i = 0; i < n; i++)
        params[i].name = (char *)names[i];
    EastType *type = east_function_type(inputs, n, maybe_int);
    IRNode *before = builtin(INT, "IntegerSubtract", 0, 2, var(INT, "a"), integer(1));
    IRNode *body = ir_variant(maybe_int, "some", before);
    IRNode *node = ir_function(type, NULL, 0, params, n, body);
    ir_node_release(before);
    ir_node_release(body);
    east_type_release(type);
    return node;
}

/* What makes a tree's node of `n` Integers and its children: the first. */
static IRNode *node_of(size_t n)
{
    static const char *const names[3] = {"a", "b", "c"};
    EastType *inputs[3] = {INT, INT, INT};
    inputs[n] = ints;
    IRVariable params[3] = {{0}};
    for (size_t i = 0; i <= n; i++)
        params[i].name = (char *)names[i];
    EastType *type = east_function_type(inputs, n + 1, INT);
    IRNode *body = var(INT, "a");
    IRNode *node = ir_function(type, NULL, 0, params, n + 1, body);
    ir_node_release(body);
    east_type_release(type);
    return node;
}

static IRNode *range(int64_t end)
{
    return builtin(ints, "ArrayRange", 0, 3, integer(0), integer(end), integer(1));
}

static IRNode *size_of(IRNode *array)
{
    return builtin(INT, "ArraySize", 1, 1, array);
}

static IRNode *generated(void)
{
    return size_of(builtin(ints, "ArrayGenerate", 1, 2, integer(N), first_of(1)));
}

static IRNode *counted(void)
{
    return size_of(range(N));
}

static IRNode *mapped(void)
{
    return size_of(builtin(ints, "ArrayMap", 2, 2, range(N), first_of(2)));
}

static IRNode *joined(void)
{
    return size_of(builtin(ints, "ArrayConcat", 1, 2, range(N - 9), range(9)));
}

static IRNode *reversed(void)
{
    return size_of(builtin(ints, "ArrayReverse", 1, 1, range(N)));
}

static IRNode *as_set(void)
{
    IRNode *set = builtin(int_set, "ArrayToSet", 2, 2, range(N), first_of(2));
    return builtin(INT, "SetSize", 1, 1, set);
}

static IRNode *as_dict(void)
{
    IRNode *dict =
        builtin(int_dict, "ArrayToDict", 3, 4, range(N), first_of(2), first_of(2), first_of(3));
    return builtin(INT, "DictSize", 2, 1, dict);
}

/* The numbers to N as a tree, each under the one before it: one root, and
 * another for each whose parent was lost. */
static IRNode *rooted(IRNode *roots)
{
    return builtin(INT, "IntegerAdd", 0, 2, size_of(roots), integer(N - 1));
}

static IRNode *as_tree(void)
{
    return rooted(
        builtin(ints, "ArrayToTree", 3, 4, range(N), first_of(2), before_first_of(2), node_of(2)));
}

static IRNode *set_as_tree(void)
{
    IRNode *set = builtin(int_set, "ArrayToSet", 2, 2, range(N), first_of(2));
    return rooted(builtin(ints, "SetToTree", 2, 3, set, before_first_of(1), node_of(1)));
}

static IRNode *dict_as_tree(void)
{
    IRNode *dict =
        builtin(int_dict, "ArrayToDict", 3, 4, range(N), first_of(2), first_of(2), first_of(3));
    return rooted(builtin(ints, "DictToTree", 3, 3, dict, before_first_of(2), node_of(2)));
}

static IRNode *split(void)
{
    EastType *text = &east_string_type;
    IRNode *repeated = builtin(text, "StringRepeat", 0, 2, string("a,"), integer(N - 1));
    return size_of(builtin(strings, "StringSplit", 0, 2, repeated, string(",")));
}

/* `made`, then for each x of 0 to N `added`, then `answer`: made is bound to
 * "out". */
static IRNode *filled(IRNode *made, IRNode *added, IRNode *answer)
{
    IRNode *counting = range(N);
    IRNode *statements[3] = {
        ir_let(&east_null_type, "out", false, false, made),
        ir_for_array(&east_null_type, "x", "i", counting, added, NULL),
        answer,
    };
    IRNode *node = ir_block(INT, statements, 3);
    for (size_t i = 0; i < 3; i++)
        ir_node_release(statements[i]);
    ir_node_release(counting);
    ir_node_release(made);
    ir_node_release(added);
    return node;
}

static IRNode *pushed(void)
{
    return filled(ir_new_array(ints, NULL, 0),
                  builtin(&east_null_type, "ArrayPushLast", 1, 2, var(ints, "out"), var(INT, "x")),
                  size_of(var(ints, "out")));
}

static IRNode *inserted(void)
{
    return filled(ir_new_dict(int_dict, NULL, NULL, 0),
                  builtin(&east_null_type, "DictInsert", 2, 3, var(int_dict, "out"), var(INT, "x"),
                          var(INT, "i")),
                  builtin(INT, "DictSize", 2, 1, var(int_dict, "out")));
}

/* WRITTEN elements written out one by one, and N - WRITTEN more. */
static IRNode *written(void)
{
    IRNode *items[WRITTEN];
    for (int i = 0; i < WRITTEN; i++)
        items[i] = integer(i);
    IRNode *array = ir_new_array(ints, items, WRITTEN);
    IRNode *set = ir_new_set(int_set, items, WRITTEN);
    IRNode *dict = ir_new_dict(int_dict, items, items, WRITTEN);
    for (int i = 0; i < WRITTEN; i++)
        ir_node_release(items[i]);
    IRNode *sizes =
        builtin(INT, "IntegerAdd", 0, 2, size_of(array), builtin(INT, "SetSize", 1, 1, set));
    sizes = builtin(INT, "IntegerAdd", 0, 2, sizes, builtin(INT, "DictSize", 2, 1, dict));
    return builtin(INT, "IntegerAdd", 0, 2, sizes, integer(N - 3 * WRITTEN));
}

/* A platform function that answers the size of what it is handed. */
static size_t shortest_seen;

static EvalResult see(EastValue **args, size_t num_args, EastType **input_types,
                      size_t num_input_types, EastType *output_type)
{
    (void)num_args;
    (void)input_types;
    (void)num_input_types;
    (void)output_type;
    size_t len = east_array_len(args[0]);
    if (len < shortest_seen) shortest_seen = len;
    return eval_ok(east_integer((int64_t)len));
}

static IRNode *handed_over(void)
{
    IRNode *list = builtin(ints, "ArrayReverse", 1, 1, range(N));
    IRNode *node = ir_platform(INT, "see", NULL, 0, &list, 1, false, false);
    ir_node_release(list);
    return node;
}

/* What fails for want of memory is caught as any error is, and what the catch
 * then does is not refused for it. */
static IRNode *caught(void)
{
    IRNode *tried = generated();
    IRNode *instead = counted();
    IRNode *node = ir_try_catch(INT, tried, "message", "stack", instead, NULL);
    ir_node_release(tried);
    ir_node_release(instead);
    return node;
}

/* ----- harness ------------------------------------------------------------ */

/* Runs the program once: true when it answered N, false when it failed for
 * want of memory. Anything else it did is a failed check. */
static bool answered(EastCompiledFn *fn, const char *what, long k)
{
    shortest_seen = SIZE_MAX;
    EvalResult r = east_call(fn, NULL, 0);
    countdown = -1;
    bool ok = r.status == EVAL_OK;
    if (ok) {
        bool whole = r.value && r.value->kind == EAST_VAL_INTEGER && r.value->data.integer == N;
        CHECK(whole, "%s, allocation %ld of %zu bytes or more refused: answered %lld, not %d", what,
              k + 1, at_least,
              r.value && r.value->kind == EAST_VAL_INTEGER ? (long long)r.value->data.integer : -1,
              N);
    } else {
        CHECK(r.error_message && strcmp(r.error_message, "out of memory") == 0,
              "%s, allocation %ld of %zu bytes or more refused: failed with \"%s\"", what, k + 1,
              at_least, r.error_message ? r.error_message : "(no message)");
    }
    CHECK(shortest_seen >= N, "%s, allocation %ld refused: handed over %zu of %d elements", what,
          k + 1, shortest_seen, N);
    if (r.value) east_value_release(r.value);
    eval_result_free(&r);
    return ok;
}

static void sweep(EastCompiledFn *fn, const char *what)
{
    /* Every allocation big enough to be a collection's, one by one; then of
     * all of them, a frame for each callback among them, a spread. */
    static const size_t sizes[2] = {256, 1};
    for (size_t s = 0; s < 2; s++) {
        at_least = sizes[s];
        bool done = false;
        for (long k = 0; !done && k < 1000000; k += s == 0 ? 1 : 1 + k / 8) {
            refused = false;
            countdown = k;
            bool ok = answered(fn, what, k);
            done = !refused;
            if (done) CHECK(ok, "%s failed with nothing refused", what);
            if (!ok) CHECK(answered(fn, what, -1), "%s failed after a run that was refused", what);
        }
        CHECK(done, "%s always had one more allocation to refuse", what);
    }
}

/* ----- encoding ----------------------------------------------------------- */

typedef struct {
    const char *name;
    ByteBuffer *(*binary)(EastValue *value, EastType *type);
    char *(*text)(EastValue *value, EastType *type);
} Encoder;

static ByteBuffer *paged(EastValue *value, EastType *type)
{
    return east_beast2_encode_paged(value, type, EAST_BEAST2_CODEC_DEFLATE);
}

static const Encoder ENCODERS[] = {
    {"beast2 v5", east_beast2_encode_full, NULL}, {"beast2 v5 in segments", paged, NULL},
    {"beast2 v4", east_beast2_encode_v4, NULL},   {"beast v1", east_beast_encode, NULL},
    {"East text", NULL, east_print_value},        {"JSON", NULL, east_json_encode},
};

/* The bytes `encoder` gives, NULL for none; free with free(). */
static uint8_t *encoded(const Encoder *encoder, EastValue *value, EastType *type, size_t *len)
{
    if (encoder->text) {
        char *text = encoder->text(value, type);
        *len = text ? strlen(text) : 0;
        return (uint8_t *)text;
    }
    ByteBuffer *buf = encoder->binary(value, type);
    uint8_t *bytes = buf ? __real_malloc(buf->len + 1) : NULL;
    *len = buf ? buf->len : 0;
    if (bytes) memcpy(bytes, buf->data, *len);
    byte_buffer_free(buf);
    return bytes;
}

static void sweep_encoder(const Encoder *encoder, const char *what, EastValue *value,
                          EastType *type)
{
    size_t len = 0;
    uint8_t *whole = encoded(encoder, value, type, &len);
    CHECK(whole != NULL, "%s does not encode as %s", what, encoder->name);
    at_least = 1;
    bool done = whole == NULL;
    for (long k = 0; !done && k < 1000000; k += 1 + k / 32) {
        refused = false;
        countdown = k;
        size_t got_len = 0;
        uint8_t *got = encoded(encoder, value, type, &got_len);
        countdown = -1;
        if (got)
            CHECK(got_len == len && memcmp(got, whole, len) == 0,
                  "%s as %s, allocation %ld refused: %zu other bytes, not its %zu", what,
                  encoder->name, k + 1, got_len, len);
        else
            CHECK(refused, "%s does not encode as %s with nothing refused", what, encoder->name);
        done = !refused;
        free(got);
        /* A failure that is reported is the encoder's, and not the next
         * program's. */
        free(east_builtin_get_error());
    }
    CHECK(done, "%s as %s always had one more allocation to refuse", what, encoder->name);
    free(whole);
}

/* Rows that compress, in more than one segment, and a type value, whose schema
 * the format knows by name. */
static void sweep_encoders(void)
{
    const char *names[2] = {"n", "text"};
    EastType *fields[2] = {INT, &east_string_type};
    EastType *row = east_struct_type(names, fields, 2);
    EastType *rows = east_array_type(row);
    EastValue *list = east_array_new(row);
    for (int i = 0; i < 400; i++) {
        EastValue *values[2] = {east_integer(i / 7), east_string("a text the next row says too")};
        EastValue *one = east_struct_new(names, values, 2, row);
        east_array_push(list, one);
        east_value_release(one);
        east_value_release(values[0]);
        east_value_release(values[1]);
    }
    EastValue *type_value = east_type_to_value(rows);
    for (size_t i = 0; i < sizeof ENCODERS / sizeof ENCODERS[0]; i++) {
        sweep_encoder(&ENCODERS[i], "a list of rows", list, rows);
        /* A type is no collection, and Beast v1 holds no recursive value. */
        if (ENCODERS[i].binary != paged && ENCODERS[i].binary != east_beast_encode)
            sweep_encoder(&ENCODERS[i], "a type", type_value, east_type_type);
    }
    east_value_release(type_value);
    east_value_release(list);
    east_type_release(rows);
    east_type_release(row);
}

/* ----- patches ------------------------------------------------------------ */

#define INTEGER "{\"type\":\"Integer\",\"value\":null}"
/* () => n */
#define PROGRAM(n)                                                                                 \
    "{\"type\":\"Function\",\"value\":{\"type\":{\"type\":\"Function\",\"value\":{\"inputs\":[],"  \
    "\"output\":" INTEGER "}},\"loc_id\":\"0\",\"captures\":[],\"parameters\":[],\"body\":{"       \
    "\"type\":\"Value\",\"value\":{\"type\":" INTEGER                                              \
    ",\"loc_id\":\"0\",\"value\":{\"type\":\"Integer\",\"value\":\"" n "\"}}}}}"

static EastValue *function_of(const char *program)
{
    EastCompiledFn *fn = calloc(1, sizeof(EastCompiledFn));
    fn->source_ir = east_json_decode(program, east_ir_type);
    fn->captures = env_new(NULL);
    CHECK(fn->source_ir != NULL, "a function's program does not decode");
    return east_function_value(fn);
}

/* A patch made against a row of another function is refused, whichever
 * allocation is. Each run has a type of its own, since what a type holds is
 * found out once. */
static void sweep_patch(void)
{
    EastValue *held = function_of(PROGRAM("1")), *other = function_of(PROGRAM("2"));
    EastType *rule = east_function_type(NULL, 0, INT);
    at_least = 1;
    bool done = false;
    for (long k = 0; !done && k < 1000; k++) {
        char field[32];
        snprintf(field, sizeof field, "rule_%ld", k);
        const char *name = field;
        EastType *row = east_struct_type(&name, &rule, 1);
        EastValue *base = east_struct_new(&name, &held, 1, row);
        EastValue *before = east_struct_new(&name, &other, 1, row);
        EastValue *both = east_struct_new((const char *[]){"before", "after"},
                                          (EastValue *[]){before, before}, 2, NULL);
        EastValue *patch = east_variant_new("replace", both, NULL);
        refused = false;
        countdown = k;
        EastValue *written = east_patch_apply(row, base, patch);
        countdown = -1;
        CHECK(!written, "allocation %ld refused: a patch is written over another function", k + 1);
        done = !refused;
        free(east_builtin_get_error());
        if (written) east_value_release(written);
        east_value_release(patch);
        east_value_release(both);
        east_value_release(before);
        east_value_release(base);
        east_type_release(row);
    }
    CHECK(done, "a patch always had one more allocation to refuse");
    east_type_release(rule);
    east_value_release(held);
    east_value_release(other);
}

int main(void)
{
    east_type_of_type_init();
    ints = east_array_type(INT);
    int_set = east_set_type(INT);
    int_dict = east_dict_type(INT, INT);
    strings = east_array_type(&east_string_type);
    const char *cases[2] = {"none", "some"};
    EastType *case_types[2] = {&east_null_type, INT};
    maybe_int = east_variant_type(cases, case_types, 2);
    EastType *program = east_function_type(NULL, 0, INT);

    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);
    PlatformRegistry *platform = platform_registry_new();
    platform_registry_add(platform, "see", see, false);

    static const struct {
        const char *what;
        IRNode *(*body)(void);
    } programs[] = {
        {"a list generated", generated},
        {"a range", counted},
        {"a list mapped", mapped},
        {"two lists joined", joined},
        {"a list reversed", reversed},
        {"a list made a Set", as_set},
        {"a list made a Dict", as_dict},
        {"a list made a tree", as_tree},
        {"a Set made a tree", set_as_tree},
        {"a Dict made a tree", dict_as_tree},
        {"a text split", split},
        {"a list pushed to in a loop", pushed},
        {"a Dict inserted into in a loop", inserted},
        {"collections written out", written},
        {"a list handed to a platform function", handed_over},
        {"a failure caught", caught},
    };
    for (size_t i = 0; i < sizeof programs / sizeof programs[0]; i++) {
        IRNode *body = programs[i].body();
        IRNode *ir = ir_function(program, NULL, 0, NULL, 0, body);
        ir_node_release(body);
        ir_resolve_scopes(ir);
        char *err = NULL;
        EastCompiledFn *fn = east_compile_fn(ir, platform, builtins, &err);
        CHECK(fn != NULL, "%s does not compile: %s", programs[i].what, err ? err : "(no message)");
        free(err);
        if (fn) {
            sweep(fn, programs[i].what);
            east_compiled_fn_free(fn);
        }
        ir_node_release(ir);
    }

    sweep_encoders();
    sweep_patch();

    platform_registry_release(platform);
    builtin_registry_free(builtins);
    east_type_release(program);
    east_type_release(maybe_int);
    east_type_release(strings);
    east_type_release(int_dict);
    east_type_release(int_set);
    east_type_release(ints);

    if (failures > 0) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("out of memory: all checks passed\n");
    return 0;
}
