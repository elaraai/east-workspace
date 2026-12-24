/*
 * Values nested far deeper than the C stack could recurse into (#2106).
 *
 * A linked list, a tree grown to one side, an array in an array: a program
 * builds each a node at a time, so nothing bounds how deep one nests. Letting
 * go of a list of 90,000 nodes overflowed an 8 MiB stack, and so did comparing
 * two, diffing them, or encoding one of 9,200 — a crash, which no program can
 * catch, where TypeScript works or raises an error.
 *
 * Each shape below nests DEPTH levels through a different kind of container —
 * a struct's last field and its first, an array, a dict and a ref — and every
 * walk of a whole value must come back from it: a release, equality and order
 * (typed and not, on two values that differ only at the bottom), `is`, a
 * diff and what applies, inverts and composes one, with the right answer; a
 * distance, with an answer or a refusal. A ring that long, and a chain of
 * closures each held by the frame the next one holds, go the same way. The
 * walks run again on a thread of a small stack.
 *
 * What an encoder writes can be read back: it refuses a value nested deeper
 * than its decoder reads, or than its stack holds, and says so, and the
 * deepest value it takes decodes to an equal one.
 *
 * Run under ASan/LSan: a release that puts part of a value off for later must
 * still let all of it go.
 */
#include <east/compat.h>

#include <east/compiler.h>
#include <east/east.h>
#include <east/env.h>
#include <east/gc.h>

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

/* Past what 8 MiB holds at 28 bytes a level: no recursion gets there. */
#define DEPTH 300000
/* And past what the small thread's stack holds. */
#define SMALL_STACK_KIB 256
#define SMALL_STACK_DEPTH 20000

#if defined(__SANITIZE_ADDRESS__)
#define SANITIZED true
#else
#define SANITIZED false
#endif

/* The container a value nests through, by its case of the type below. */
static const char *const SHAPES[] = {"last", "first", "array", "dict", "ref"};
#define SHAPE_COUNT (sizeof(SHAPES) / sizeof(SHAPES[0]))

/* Nested = Recursive(self => Variant{array: Array<self>, dict: Dict<Integer, self>,
 * first: {inner: self, z: Integer}, last: {a: Integer, inner: self}, leaf: Integer,
 * ref: Ref<self>}) */
static EastType *nested_t, *cases_t;

static EastType *nested_type(void)
{
    EastType *self = east_recursive_type_new();
    const char *first_names[2] = {"inner", "z"}, *last_names[2] = {"a", "inner"};
    EastType *first_types[2] = {self, &east_integer_type};
    EastType *last_types[2] = {&east_integer_type, self};
    const char *names[6] = {"array", "dict", "first", "last", "leaf", "ref"};
    EastType *types[6] = {
        east_array_type(self),
        east_dict_type(&east_integer_type, self),
        east_struct_type(first_names, first_types, 2),
        east_struct_type(last_names, last_types, 2),
        &east_integer_type,
        east_ref_type(self),
    };
    east_recursive_type_set(self, east_variant_type(names, types, 6));
    return east_recursive_type_intern(self);
}

static EastType *case_type(const char *name)
{
    return cases_t->data.variant.cases[east_variant_type_case_idx(cases_t, name)].type;
}

/* `inner` one level further in; takes its reference. */
static EastValue *wrapped(const char *shape, EastValue *inner)
{
    EastValue *one = east_integer(1);
    EastValue *held = NULL;
    if (strcmp(shape, "array") == 0) {
        held = east_array_new(nested_t);
        east_array_push(held, inner);
    } else if (strcmp(shape, "dict") == 0) {
        held = east_dict_new(&east_integer_type, nested_t);
        east_dict_set(held, one, inner);
    } else if (strcmp(shape, "ref") == 0) {
        held = east_ref_new(inner);
    } else {
        bool last = strcmp(shape, "last") == 0;
        const char *names[2] = {last ? "a" : "inner", last ? "inner" : "z"};
        EastValue *values[2] = {last ? one : inner, last ? inner : one};
        held = east_struct_new(names, values, 2, case_type(shape));
    }
    EastValue *v = east_variant_new(shape, held, cases_t);
    east_value_release(held);
    east_value_release(one);
    east_value_release(inner);
    return v;
}

/* `depth` levels of `shape` round the Integer `bottom`. */
static EastValue *nested(const char *shape, int depth, int64_t bottom)
{
    EastValue *n = east_integer(bottom);
    EastValue *v = east_variant_new("leaf", n, cases_t);
    east_value_release(n);
    for (int i = 0; i < depth; i++)
        v = wrapped(shape, v);
    return v;
}

static BuiltinRegistry *builtins;

/* A builtin over nested values; its error, when it fails, in *error. */
static EastValue *builtin(const char *name, EastValue **args, size_t n, char **error)
{
    EastType *type_params[2] = {nested_t, east_patch_type(nested_t)};
    bool patch = strcmp(name, "Diff") == 0 || strstr(name, "Patch") != NULL;
    free(east_builtin_get_error());
    EastValue *r = builtin_registry_get(builtins, name, type_params, patch ? 2 : 1)(args, n);
    *error = r ? NULL : east_builtin_get_error();
    return r;
}

static void expect_boolean(const char *name, EastValue *a, EastValue *b, bool want,
                           const char *shape)
{
    EastValue *args[2] = {a, b};
    char *error;
    EastValue *r = builtin(name, args, 2, &error);
    CHECK(r && r->kind == EAST_VAL_BOOLEAN && r->data.boolean == want,
          "%s of two values nested by %s: expected %s, got %s", name, shape,
          want ? "true" : "false",
          r ? (r->data.boolean ? "true" : "false") : (error ? error : "no message"));
    east_value_release(r);
    free(error);
}

/* The patch builtins: the diff of `a` and `c` takes the one to the other. */
static void check_patches(EastValue *a, EastValue *c, const char *shape)
{
    char *error;
    EastValue *ends[2] = {a, c};
    EastValue *diff = builtin("Diff", ends, 2, &error);
    CHECK(diff && strcmp(east_variant_case_name(diff), "replace") == 0,
          "Diff of two values nested by %s is no replace: %s", shape, error ? error : "");
    free(error);
    if (!diff) return;

    EastValue *applying[2] = {a, diff};
    EastValue *applied = builtin("ApplyPatch", applying, 2, &error);
    CHECK(applied && east_value_equal(applied, c), "ApplyPatch to a value nested by %s: %s", shape,
          error ? error : "another value");
    east_value_release(applied);
    free(error);

    EastValue *back = builtin("InvertPatch", &diff, 1, &error);
    CHECK(back != NULL, "InvertPatch of a value nested by %s: %s", shape, error ? error : "");
    free(error);
    if (back) {
        EastValue *both[2] = {diff, back};
        EastValue *round = builtin("ComposePatch", both, 2, &error);
        CHECK(round != NULL, "ComposePatch of values nested by %s: %s", shape, error ? error : "");
        east_value_release(round);
        free(error);
    }
    east_value_release(back);
    east_value_release(diff);
}

/* A distance answers, or says why it cannot. */
static void check_distance(EastValue *a, EastValue *c, const char *shape)
{
    const char *name = "normalized";
    EastType *null_t = &east_null_type;
    EastValue *measure = east_variant_new(name, east_null(), east_variant_type(&name, &null_t, 1));
    EastValue *args[3] = {a, c, measure};
    char *error;
    EastValue *r = builtin("Distance", args, 3, &error);
    CHECK(r ? r->kind == EAST_VAL_FLOAT : error && strstr(error, "nested too deeply"),
          "Distance of two values nested by %s: %s", shape, error ? error : "no message");
    east_value_release(r);
    free(error);
}

/* Every walk of a whole value, over three that nest `depth` levels: two the
 * same, and one that differs only at the bottom. */
static void check_walks(const char *shape, int depth)
{
    EastValue *a = nested(shape, depth, 1);
    EastValue *b = nested(shape, depth, 1);
    EastValue *c = nested(shape, depth, 2);

    CHECK(east_value_equal(a, b), "two equal values nested by %s are not equal", shape);
    CHECK(!east_value_equal(a, c), "two values nested by %s that differ are equal", shape);
    CHECK(east_value_compare(a, b) == 0, "two equal values nested by %s are ordered", shape);
    CHECK(east_value_compare(a, c) < 0, "the lesser value nested by %s is not before", shape);
    CHECK(east_value_compare(c, a) > 0, "the greater value nested by %s is not after", shape);

    expect_boolean("Equal", a, b, true, shape);
    expect_boolean("Equal", a, c, false, shape);
    expect_boolean("NotEqual", a, c, true, shape);
    expect_boolean("Less", a, c, true, shape);
    expect_boolean("Less", c, a, false, shape);
    expect_boolean("GreaterEqual", a, b, true, shape);
    /* Two arrays, dicts or refs are each only itself; two structs are what
     * they hold. */
    bool by_value = strcmp(shape, "first") == 0 || strcmp(shape, "last") == 0;
    expect_boolean("Is", a, b, by_value, shape);
    expect_boolean("Is", a, c, false, shape);
    check_patches(a, c, shape);
    check_distance(a, c, shape);

    /* As the elements of a set, which orders them. */
    EastValue *set = east_set_new(nested_t);
    east_set_insert(set, c);
    east_set_insert(set, a);
    east_set_insert(set, b);
    CHECK(east_set_len(set) == 2 && east_set_at(set, 0) == a && east_set_at(set, 1) == c,
          "a set of values nested by %s holds %zu", shape, east_set_len(set));
    CHECK(east_set_has(set, b), "a set does not find a value nested by %s", shape);
    east_value_release(set);

    east_value_release(a);
    east_value_release(b);
    east_value_release(c);
}

/* A ring of `length` arrays, each holding the next. */
static EastValue *ring(int length)
{
    EastValue *first = east_array_new(nested_t);
    EastValue *v = east_variant_new("array", first, cases_t);
    EastValue *start = v;
    east_value_retain(start);
    for (int i = 1; i < length; i++)
        v = wrapped("array", v);
    east_array_push(first, v);
    east_value_release(v);
    east_value_release(first);
    return start;
}

static void check_rings(void)
{
    east_gc_collect_full();
    size_t before = east_gc_tracked_count();
    EastValue *a = ring(DEPTH);
    EastValue *b = ring(DEPTH);
    expect_boolean("Equal", a, b, true, "a ring of arrays");
    expect_boolean("Less", a, b, false, "a ring of arrays");
    east_value_release(a);
    east_value_release(b);
    east_gc_collect_full();
    CHECK(east_gc_tracked_count() == before, "%zu values of two rings outlived them",
          east_gc_tracked_count() - before);
}

/* Closures each bound in the frame the next one holds, held at the last. */
static void check_closure_chain(void)
{
    east_gc_collect_full();
    size_t before = east_gc_tracked_count();
    EastValue *last = NULL;
    for (int k = 0; k < DEPTH; k++) {
        Environment *frame = env_new(NULL);
        if (last) env_set(frame, "g", last);
        east_value_release(last);
        EastCompiledFn *fn = calloc(1, sizeof(EastCompiledFn));
        CHECK(frame && fn, "out of memory building a chain of closures");
        if (!frame || !fn) return;
        fn->captures = frame; /* takes the frame's reference */
        last = east_function_value(fn);
    }
    east_value_release(last);
    CHECK(east_gc_tracked_count() == before, "%zu closures of a dropped chain were not let go",
          east_gc_tracked_count() - before);
}

/* ----- encoders ----- */

typedef struct {
    const char *what;
    ByteBuffer *(*encode)(EastValue *value);
    EastValue *(*decode)(const ByteBuffer *bytes);
} Codec;

static ByteBuffer *encode_v5(EastValue *value)
{
    return east_beast2_encode_v5(value, nested_t, EAST_BEAST2_CODEC_NONE, false);
}

static ByteBuffer *encode_v4(EastValue *value)
{
    return east_beast2_encode_v4(value, nested_t);
}

static EastValue *decode_one(const ByteBuffer *bytes)
{
    return east_beast2_decode_full(bytes->data, bytes->len, nested_t);
}

/* As the one element of a collection, whose elements are encoded each on
 * their own and read back under it. */
static EastValue *in_array(EastValue *value)
{
    EastValue *rows = east_array_new(nested_t);
    east_array_push(rows, value);
    return rows;
}

static ByteBuffer *encode_paged(EastValue *value)
{
    EastValue *rows = in_array(value);
    ByteBuffer *bytes =
        east_beast2_encode_paged(rows, east_array_type(nested_t), EAST_BEAST2_CODEC_NONE);
    east_value_release(rows);
    return bytes;
}

static ByteBuffer *encode_indexed(EastValue *value)
{
    EastValue *rows = in_array(value);
    ByteBuffer *bytes =
        east_beast2_encode_v5(rows, east_array_type(nested_t), EAST_BEAST2_CODEC_NONE, true);
    east_value_release(rows);
    return bytes;
}

static EastValue *decode_row(const ByteBuffer *bytes)
{
    EastValue *rows = east_beast2_decode_full(bytes->data, bytes->len, east_array_type(nested_t));
    EastValue *row = rows ? east_array_get(rows, 0) : NULL;
    if (row) east_value_retain(row);
    east_value_release(rows);
    return row;
}

static const Codec CODECS[] = {
    {"beast2 v5", encode_v5, decode_one},
    {"beast2 v4", encode_v4, decode_one},
    {"a paged beast2 v5", encode_paged, decode_row},
    {"an indexed beast2 v5", encode_indexed, decode_row},
};

/* Whether `depth` levels encode. Refused, the encoder must say it is for how
 * deep they nest; taken, with `read_back`, they must decode to an equal value.
 * A sanitizer's frames are many times larger, the decoder's most of all: it
 * may run out of stack where the encoder did not, and says so. */
static bool encodes(const Codec *codec, const char *shape, int depth, bool read_back)
{
    EastValue *v = nested(shape, depth, 1);
    free(east_builtin_get_error());
    ByteBuffer *bytes = codec->encode(v);
    char *error = bytes ? NULL : east_builtin_get_error();
    CHECK(bytes || (error && strstr(error, "nested too deeply")),
          "%s of %d levels by %s refused with \"%s\"", codec->what, depth, shape,
          error ? error : "(no message)");
    free(error);
    if (bytes && read_back) {
        EastValue *read = codec->decode(bytes);
        error = read ? NULL : east_builtin_get_error();
        bool out_of_stack = SANITIZED && error && strstr(error, "nested too deeply");
        CHECK((read && east_value_equal(read, v)) || out_of_stack,
              "%s of %d levels by %s was written, and reads back as %s", codec->what, depth, shape,
              read ? "another value" : (error ? error : "nothing"));
        east_value_release(read);
        free(error);
    }
    bool ok = bytes != NULL;
    if (bytes) byte_buffer_free(bytes);
    east_value_release(v);
    return ok;
}

static void check_codec(const Codec *codec, const char *shape)
{
    if (encodes(codec, shape, DEPTH, true)) return;
    int taken = 1, refused = DEPTH;
    while (refused - taken > 1) {
        int middle = taken + (refused - taken) / 2;
        if (encodes(codec, shape, middle, false))
            taken = middle;
        else
            refused = middle;
    }
    CHECK(taken >= 1000, "%s takes only %d levels by %s", codec->what, taken, shape);
    encodes(codec, shape, taken, true);
}

/* ----- a small stack ----- */

static void *walks_and_codecs(void *arg)
{
    const char *shape = arg;
    check_walks(shape, SMALL_STACK_DEPTH);
    for (size_t c = 0; c < sizeof(CODECS) / sizeof(CODECS[0]); c++)
        encodes(&CODECS[c], shape, SMALL_STACK_DEPTH, true);
    return NULL;
}

/* Runs on a thread of a small stack; on Windows, whose threads do not keep to
 * the stack they ask for (compat.h), on this one. Values stay on the thread
 * that made them, as the collector asks. */
static void check_on_a_small_stack(const char *shape)
{
#ifdef _WIN32
    walks_and_codecs((void *)shape);
#else
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, (size_t)SMALL_STACK_KIB * 1024);
    pthread_t t;
    if (pthread_create(&t, &attr, walks_and_codecs, (void *)shape) != 0)
        CHECK(false, "cannot start a thread with a %d KiB stack", SMALL_STACK_KIB);
    else
        pthread_join(t, NULL);
    pthread_attr_destroy(&attr);
#endif
}

int main(void)
{
    builtins = builtin_registry_new();
    east_register_all_builtins(builtins);
    nested_t = nested_type();
    cases_t = nested_t->data.recursive.node;

    for (size_t s = 0; s < SHAPE_COUNT; s++) {
        check_walks(SHAPES[s], DEPTH);
        for (size_t c = 0; c < sizeof(CODECS) / sizeof(CODECS[0]); c++)
            check_codec(&CODECS[c], SHAPES[s]);
        check_on_a_small_stack(SHAPES[s]);
    }
    check_rings();
    check_closure_chain();

    builtin_registry_free(builtins);
    east_gc_collect_full();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("deep values gate: all checks passed\n");
    return 0;
}
