/*
 * What a beast2 reader takes a container reference to, and what a function
 * value's IR must be — v4 and v5 alike.
 *
 * A v4 blob holds every Array, Set, Dict and Ref once, in its value table,
 * and names it by row; a v5 blob writes a container where it first stands and
 * names it again by a back-reference. Either way the name is only bytes: a
 * reader hands out the container it names only where the position expects a
 * container of that very type, and never as a Set's element or a Dict's key
 * that another position also holds — such a key could change under the set it
 * orders. A function value's IR is a Function node (AsyncFunction for an async
 * function) whose captures and parameters are Variable nodes, checked before
 * any of it is read, with the words TypeScript's reader uses. And a closure is
 * written with each capture as the value its variable holds, under the
 * variable's own type, which is what the reader binds back.
 *
 * Every input is a small byte array, the bytes the encoder writes with one
 * byte changed where a case needs it. The v4 decoders let go of their value
 * table's reference to every row, which the counts below hold them to; run
 * under ASan/LSan as well for the closures' lifetimes.
 */

#include <east/compat.h>
#include <east/compiler.h>
#include <east/east.h>
#include <east/env.h>
#include <east/serialization.h>
#include <east/type_of_type.h>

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

/* Drops any message a previous step left, so the next one read is this
 * step's own. */
static void clear_error(void)
{
    free(east_builtin_get_error());
}

/* `got` must be no value, with a message holding `words`. */
static void check_refused(EastValue *got, const char *words, const char *what)
{
    char *err = east_builtin_get_error();
    CHECK(got == NULL, "%s: decoded, where it must be refused", what);
    CHECK(err && strstr(err, words), "%s: refused with \"%s\", expected it to say \"%s\"", what,
          err ? err : "(no message)", words);
    free(err);
    if (got) east_value_release(got);
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

static EastType *pair_type(const char *a, EastType *ta, const char *b, EastType *tb)
{
    const char *names[] = {a, b};
    EastType *types[] = {ta, tb};
    return east_struct_type(names, types, 2);
}

/* ------------------------------------------------------------------ */
/*  v4: a row is named only as the type it is                          */
/* ------------------------------------------------------------------ */

/* {a: [1], b: ["x"]} as Struct{a: Array<Integer>, b: Array<String>}: rows 0
 * (the Integers) and 1 (the Strings), the value stream naming 0 then 1. */
static const uint8_t V4_TWO_ARRAYS[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x10, 0x04, 0x05, 0x02, 0x0a, 0x00, 0x01,
    0x0a, 0x02, 0x09, 0x02, 0x01, 0x61, 0x01, 0x01, 0x62, 0x03, 0x03, 0x01, 0x01, 0x78, 0x01,
    0x00, 0x0b, 0x02, 0x04, 0x0a, 0x00, 0x01, 0x02, 0x04, 0x0a, 0x02, 0x01, 0x00, 0x00, 0x01};

static void test_v4_row_named_as_another_type(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    EastType *as = east_array_type(&east_string_type);
    EastType *type = pair_type("a", ai, "b", as);

    clear_error();
    EastValue *v = east_beast2_decode_full(V4_TWO_ARRAYS, sizeof V4_TWO_ARRAYS, type);
    CHECK(v != NULL, "the blob as written does not decode");
    if (v) east_value_release(v);

    /* The value stream names the Strings for `a` and the Integers for `b`. */
    uint8_t swapped[sizeof V4_TWO_ARRAYS];
    memcpy(swapped, V4_TWO_ARRAYS, sizeof swapped);
    swapped[sizeof swapped - 2] = 0x01;
    swapped[sizeof swapped - 1] = 0x00;
    check_refused(east_beast2_decode_full(swapped, sizeof swapped, type),
                  "is not of the type it is named as", "v4 rows named as each other's type");
    clear_error();
    check_refused(east_beast2_decode_auto(swapped, sizeof swapped),
                  "is not of the type it is named as", "v4 rows named crosswise, self-described");
}

/* {s: {[1]}, a: [1]} as Struct{s: Set<Array<Integer>>, a: Array<Integer>}:
 * rows 0 (the Set), 1 (its element) and 2 (`a`), the stream naming 0 and 2. */
static const uint8_t V4_SET_AND_ARRAY[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x0f, 0x03, 0x04, 0x02, 0x0a, 0x00, 0x0c, 0x01,
    0x09, 0x02, 0x01, 0x73, 0x02, 0x01, 0x61, 0x01, 0x01, 0x00, 0x01, 0x00, 0x10, 0x03, 0x04, 0x0c,
    0x01, 0x01, 0x01, 0x04, 0x0a, 0x00, 0x01, 0x02, 0x04, 0x0a, 0x00, 0x01, 0x02, 0x00, 0x02};

/* {a: k, s: {k}}, one array `k` both: the encoder writes the Set's element as
 * the row `a` names. Struct{a: Array<Integer>, s: Set<Array<Integer>>}. */
static const uint8_t V4_KEY_SHARED[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x04, 0x0f, 0x03, 0x04, 0x02, 0x0a, 0x00,
    0x0c, 0x01, 0x09, 0x02, 0x01, 0x61, 0x01, 0x01, 0x73, 0x02, 0x01, 0x00, 0x01, 0x00,
    0x0b, 0x02, 0x04, 0x0a, 0x00, 0x01, 0x02, 0x04, 0x0c, 0x01, 0x01, 0x00, 0x00, 0x01};

static void test_v4_key_named_elsewhere(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    EastType *sa = east_set_type(ai);
    EastType *set_first = pair_type("s", sa, "a", ai);
    EastType *array_first = pair_type("a", ai, "s", sa);

    clear_error();
    EastValue *v = east_beast2_decode_full(V4_SET_AND_ARRAY, sizeof V4_SET_AND_ARRAY, set_first);
    CHECK(v != NULL, "a Set of arrays beside an array does not decode");
    if (v) east_value_release(v);

    /* `a` names the row the Set holds as its element. */
    uint8_t aliased[sizeof V4_SET_AND_ARRAY];
    memcpy(aliased, V4_SET_AND_ARRAY, sizeof aliased);
    aliased[sizeof aliased - 1] = 0x01;
    check_refused(east_beast2_decode_full(aliased, sizeof aliased, set_first),
                  "a Set's element or a Dict's key named elsewhere",
                  "v4 field naming a Set's element");

    /* The Set's element names the row `a` names, which is filled after it. */
    clear_error();
    check_refused(east_beast2_decode_full(V4_KEY_SHARED, sizeof V4_KEY_SHARED, array_first),
                  "a Set's element or a Dict's key named elsewhere",
                  "v4 Set element naming a field's row");
}

/* ------------------------------------------------------------------ */
/*  v5: a back-reference names only a container of its own type        */
/* ------------------------------------------------------------------ */

/* {a: [], b: []} as Struct{a: Array<Integer>, b: Array<Float>}: the frame
 * holds NEW, end, NEW, end. */
static const uint8_t V5_INTEGERS_AND_FLOATS[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x10, 0x04, 0x05,
    0x02, 0x0a, 0x00, 0x03, 0x0a, 0x02, 0x09, 0x02, 0x01, 0x61, 0x01, 0x01,
    0x62, 0x03, 0x01, 0x00, 0x00, 0x04, 0x04, 0x00, 0x00, 0x00, 0x00};

/* {a: k, s: {k}}, one array `k` both: the Set's element is a back-reference
 * to `a`. Struct{a: Array<Integer>, s: Set<Array<Integer>>}. */
static const uint8_t V5_KEY_REFERS_OUT[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x0f, 0x03, 0x04, 0x02,
    0x0a, 0x00, 0x0c, 0x01, 0x09, 0x02, 0x01, 0x61, 0x01, 0x01, 0x73, 0x02, 0x01,
    0x00, 0x00, 0x09, 0x09, 0x00, 0x01, 0x02, 0x00, 0x00, 0x01, 0x01, 0x02, 0x00};

/* {s: {k}, a: k}: `a` is a back-reference to the Set's element.
 * Struct{s: Set<Array<Integer>>, a: Array<Integer>}. */
static const uint8_t V5_FIELD_REFERS_INTO_KEY[] = {
    0x89, 0x45, 0x61, 0x73, 0x74, 0x0d, 0x0a, 0x05, 0x00, 0x0f, 0x03, 0x04, 0x02,
    0x0a, 0x00, 0x0c, 0x01, 0x09, 0x02, 0x01, 0x73, 0x02, 0x01, 0x61, 0x01, 0x01,
    0x00, 0x00, 0x09, 0x09, 0x00, 0x01, 0x00, 0x01, 0x02, 0x00, 0x00, 0x01, 0x01};

static void test_v5_reference_to_another_type(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    EastType *af = east_array_type(&east_float_type);
    EastType *type = pair_type("a", ai, "b", af);

    clear_error();
    EastValue *v =
        east_beast2_decode_full(V5_INTEGERS_AND_FLOATS, sizeof V5_INTEGERS_AND_FLOATS, type);
    CHECK(v != NULL, "two empty arrays do not decode");
    if (v) east_value_release(v);

    /* `b`, the Floats, is written as a back-reference to `a`, the Integers. */
    uint8_t aliased[sizeof V5_INTEGERS_AND_FLOATS];
    memcpy(aliased, V5_INTEGERS_AND_FLOATS, sizeof aliased);
    aliased[sizeof aliased - 2] = 0x01;
    aliased[sizeof aliased - 1] = 0x01;
    check_refused(east_beast2_decode_full(aliased, sizeof aliased, type),
                  "names a container of another type", "v5 Floats naming the Integers");
    clear_error();
    check_refused(east_beast2_decode_auto(aliased, sizeof aliased),
                  "names a container of another type", "v5 cross-type reference, self-described");

    /* The same reference between two fields of one type stands. */
    EastType *same = pair_type("a", ai, "b", ai);
    ByteBuffer *blob = NULL;
    {
        EastValue *a = east_array_new(&east_integer_type);
        const char *names[] = {"a", "b"};
        EastValue *fields[] = {a, a};
        EastValue *pair = east_struct_new(names, fields, 2, same);
        blob = east_beast2_encode_v5(pair, same, EAST_BEAST2_CODEC_NONE, false);
        east_value_release(pair);
        east_value_release(a);
    }
    CHECK(blob != NULL, "encoding one array under two fields failed");
    if (blob) {
        clear_error();
        EastValue *d = east_beast2_decode_full(blob->data, blob->len, same);
        CHECK(d != NULL, "one array under two fields of its type does not decode");
        if (d)
            CHECK(east_struct_get_field_idx(d, 0) == east_struct_get_field_idx(d, 1),
                  "one array under two fields decodes as two arrays");
        if (d) east_value_release(d);
        byte_buffer_free(blob);
    }
}

static void test_v5_key_names_a_container_elsewhere(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    EastType *sa = east_set_type(ai);

    clear_error();
    check_refused(east_beast2_decode_full(V5_KEY_REFERS_OUT, sizeof V5_KEY_REFERS_OUT,
                                          pair_type("a", ai, "s", sa)),
                  "names a container defined elsewhere", "v5 Set element referring to a field");
    clear_error();
    check_refused(east_beast2_decode_full(V5_FIELD_REFERS_INTO_KEY, sizeof V5_FIELD_REFERS_INTO_KEY,
                                          pair_type("s", sa, "a", ai)),
                  "back-reference names a container", "v5 field referring into a Set element");
}

/* One row {a: [], b: <back-reference to a>, c: 1} of
 * Array<Struct{a: Array<Integer>, b: Array<Float>, c: Integer}>, read through
 * the sequential reader projected to its two arrays: the projected read holds
 * a reference to its type as the whole decode does. */
static void test_v5_projected_reference_to_another_type(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    EastType *af = east_array_type(&east_float_type);
    const char *names[] = {"a", "b", "c"};
    EastType *types[] = {ai, af, &east_integer_type};
    EastType *row = east_struct_type(names, types, 3);
    EastType *wire = east_array_type(row);
    EastType *proj = east_array_type(pair_type("a", ai, "b", af));

    /* The header of an empty Array of these rows, its one frame dropped. */
    EastValue *empty = east_array_new(row);
    ByteBuffer *blob = east_beast2_encode_v5(empty, wire, EAST_BEAST2_CODEC_NONE, false);
    east_value_release(empty);
    static const uint8_t empty_frame[] = {0x00, 0x02, 0x02, 0x00, 0x00};
    bool ends = blob && blob->len > sizeof empty_frame;
    if (ends) {
        size_t at = blob->len - sizeof empty_frame;
        ends = memcmp(&blob->data[at], empty_frame, sizeof empty_frame) == 0;
    }
    CHECK(ends, "an empty Array of rows does not end in the one empty frame");
    if (!ends) {
        byte_buffer_free(blob);
        return;
    }
    blob->len -= sizeof empty_frame;
    /* One frame: NEW, one row — a NEW and empty, b a back-reference to a,
     * c = 1 — and the root's terminator. */
    static const uint8_t frame[] = {0x00, 0x08, 0x08, 0x00, 0x01, 0x00,
                                    0x00, 0x01, 0x01, 0x02, 0x00};
    byte_buffer_write_bytes(blob, frame, sizeof frame);

    Beast2SegmentReader *r = east_beast2_reader_new(blob->data, blob->len, wire);
    Beast2Projection *pr = east_beast2_projection_new(wire, proj);
    CHECK(r && pr, "the reader or the projection does not open");
    if (r && pr) {
        east_beast2_reader_set_projection(r, pr);
        clear_error();
        check_refused(east_beast2_reader_next(r), "names a container of another type",
                      "v5 projected Floats naming the Integers");
    }
    east_beast2_reader_free(r);
    east_beast2_projection_free(pr);
    byte_buffer_free(blob);
}

/* ------------------------------------------------------------------ */
/*  Function values                                                    */
/* ------------------------------------------------------------------ */

#define T_INTEGER "{\"type\":\"Integer\",\"value\":null}"
#define T_REF_INTEGER "{\"type\":\"Ref\",\"value\":" T_INTEGER "}"
#define VALUE_ONE                                                                                  \
    "{\"type\":\"Value\",\"value\":{\"type\":" T_INTEGER ",\"loc_id\":\"0\",\"value\":"            \
    "{\"type\":\"Integer\",\"value\":\"1\"}}}"
#define VARIABLE_R                                                                                 \
    "{\"type\":\"Variable\",\"value\":{\"type\":" T_REF_INTEGER ",\"loc_id\":\"0\",\"name\":"      \
    "\"r\",\"mutable\":true,\"captured\":true}}"

/* () => 1, written as an AsyncFunction node. */
static const char *ASYNC_NODE =
    "{\"type\":\"AsyncFunction\",\"value\":{\"type\":{\"type\":\"AsyncFunction\",\"value\":"
    "{\"inputs\":[],\"output\":" T_INTEGER "}},\"loc_id\":\"0\",\"captures\":[],"
    "\"parameters\":[],\"body\":" VALUE_ONE "}}";

/* (x: Integer) => 1, its parameter written as a Value node. */
static const char *VALUE_AS_PARAMETER =
    "{\"type\":\"Function\",\"value\":{\"type\":{\"type\":\"Function\",\"value\":"
    "{\"inputs\":[" T_INTEGER "],\"output\":" T_INTEGER "}},\"loc_id\":\"0\",\"captures\":[],"
    "\"parameters\":[" VALUE_ONE "],\"body\":" VALUE_ONE "}}";

/* () => r, capturing the mutable variable r: Ref<Integer>. */
static const char *CAPTURES_REF =
    "{\"type\":\"Function\",\"value\":{\"type\":{\"type\":\"Function\",\"value\":"
    "{\"inputs\":[],\"output\":" T_REF_INTEGER "}},\"loc_id\":\"0\",\"captures\":[" VARIABLE_R
    "],\"parameters\":[],\"body\":" VARIABLE_R "}}";

/* A function value over the IR `ir_json`, its one capture (when named) bound
 * to `captured`, as a closure holds it. */
static EastValue *function_over(const char *ir_json, const char *capture, EastValue *captured)
{
    EastValue *ir = east_json_decode(ir_json, east_ir_type);
    CHECK(ir != NULL, "the IR fixture does not decode");
    if (!ir) return NULL;
    EastCompiledFn *fn = calloc(1, sizeof *fn);
    if (!fn) {
        east_value_release(ir);
        return NULL;
    }
    fn->source_ir = ir;
    fn->captures = env_new(NULL);
    if (capture) env_set(fn->captures, capture, captured);
    return east_function_value(fn);
}

typedef ByteBuffer *(*Encoder)(EastValue *, EastType *);

static void check_function_refused(const char *ir_json, EastType *type, const char *words,
                                   const char *what)
{
    EastValue *fv = function_over(ir_json, NULL, NULL);
    if (!fv) return;
    static const Encoder encoders[] = {east_beast2_encode_v4, east_beast2_encode_full};
    static const char *names[] = {"v4", "v5"};
    for (int e = 0; e < 2; e++) {
        ByteBuffer *blob = encoders[e](fv, type);
        CHECK(blob != NULL, "%s %s: the function value does not encode", names[e], what);
        if (!blob) continue;
        char label[128];
        snprintf(label, sizeof label, "%s %s", names[e], what);
        clear_error();
        check_refused(east_beast2_decode_full(blob->data, blob->len, type), words, label);
        byte_buffer_free(blob);
    }
    east_value_release(fv);
}

static void test_function_ir_shape(void)
{
    /* An AsyncFunction node does not stand for a function value. */
    EastType *sync_t = east_function_type(NULL, 0, &east_integer_type);
    check_function_refused(ASYNC_NODE, sync_t, "Expected Function IR, got AsyncFunction",
                           "AsyncFunction IR under a Function type");

    /* A parameter that is not a Variable names nothing. */
    EastType *inputs[] = {&east_integer_type};
    EastType *unary_t = east_function_type(inputs, 1, &east_integer_type);
    check_function_refused(VALUE_AS_PARAMETER, unary_t, "parameter 0 is a Value node",
                           "a Value node as a parameter");
}

/* A closure whose captured variable holds a Ref is written holding that Ref,
 * which it reads back holding; the Ref it was written from is untouched. */
static void test_closure_capturing_a_ref(void)
{
    EastType *ref_t = east_ref_type(&east_integer_type);
    EastType *type = east_function_type(NULL, 0, ref_t);
    EastValue *five = east_integer(5);
    EastValue *ref = east_ref_new(five);
    east_value_release(five);
    EastValue *fv = function_over(CAPTURES_REF, "r", ref);
    if (!fv) {
        east_value_release(ref);
        return;
    }
    static const Encoder encoders[] = {east_beast2_encode_v4, east_beast2_encode_full};
    static const char *names[] = {"v4", "v5"};
    for (int e = 0; e < 2; e++) {
        clear_error();
        ByteBuffer *blob = encoders[e](fv, type);
        CHECK(blob != NULL, "%s: a closure capturing a Ref does not encode", names[e]);
        if (!blob) continue;
        EastValue *d = east_beast2_decode_full(blob->data, blob->len, type);
        CHECK(d != NULL, "%s: a closure capturing a Ref does not decode", names[e]);
        if (d && d->data.function.compiled) {
            EastValue *cap = env_get(d->data.function.compiled->captures, "r");
            EastValue *held = cap && cap->kind == EAST_VAL_REF ? east_ref_get(cap) : NULL;
            CHECK(held && held->kind == EAST_VAL_INTEGER && held->data.integer == 5,
                  "%s: the capture reads back as something other than a Ref holding 5", names[e]);
        }
        if (d) east_value_release(d);
        byte_buffer_free(blob);
        /* Held by this test and the closure, and still holding 5. */
        EastValue *still = east_ref_get(ref);
        CHECK(ref->ref_count == 2 && still && still->kind == EAST_VAL_INTEGER &&
                  still->data.integer == 5,
              "%s: writing the closure changed the Ref it captures", names[e]);
    }
    east_value_release(fv);
    east_value_release(ref);
}

/* ------------------------------------------------------------------ */
/*  v4 value table: a variant written under a wider type               */
/* ------------------------------------------------------------------ */

/* A variant made under Variant{a: Null, b: Array<Integer>} is written under
 * Variant{a: Null, aa: Integer, b: Array<Integer>}, where its case has
 * another place: the table holds the array its case carries. */
static void test_v4_variant_under_a_wider_type(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    const char *narrow_names[] = {"a", "b"};
    EastType *narrow_types[] = {&east_null_type, ai};
    EastType *narrow = east_variant_type(narrow_names, narrow_types, 2);
    const char *wide_names[] = {"a", "aa", "b"};
    EastType *wide_types[] = {&east_null_type, &east_integer_type, ai};
    EastType *wide = east_variant_type(wide_names, wide_types, 3);

    EastValue *arr = east_array_new(&east_integer_type);
    EastValue *seven = east_integer(7);
    east_array_push(arr, seven);
    east_value_release(seven);
    EastValue *v = east_variant_new("b", arr, narrow);
    east_value_release(arr);

    clear_error();
    ByteBuffer *blob = east_beast2_encode_v4(v, wide);
    CHECK(blob != NULL, "a variant under a wider type does not encode");
    if (blob) {
        EastValue *d = east_beast2_decode_full(blob->data, blob->len, wide);
        CHECK(d != NULL, "a variant written under a wider type does not decode");
        if (d) {
            EastValue *payload = d->data.variant.value;
            EastValue *first =
                payload && payload->kind == EAST_VAL_ARRAY ? east_array_get(payload, 0) : NULL;
            CHECK(d->data.variant.case_idx == 2 && first && first->data.integer == 7,
                  "a variant written under a wider type reads back as another value");
            east_value_release(d);
        }
        byte_buffer_free(blob);
    }
    east_value_release(v);
}

/* ------------------------------------------------------------------ */
/*  v4 decoders release their value table                              */
/* ------------------------------------------------------------------ */

/* A row the value table made is held by the value it stands in and by nothing
 * else: the table lets go of its own reference, so releasing the value frees
 * the row. (The collector's list still reaches a row held once too often, so
 * a leak checker does not see it: the count is what is checked.) */
static void check_held_once(EastValue *row, const char *what)
{
    CHECK(row && row->ref_count == 1, "%s: a row is held %d times, not once", what,
          row ? row->ref_count : 0);
}

static void test_v4_decoders_release_rows(void)
{
    EastType *ai = east_array_type(&east_integer_type);
    EastType *as = east_array_type(&east_string_type);
    EastType *type = pair_type("a", ai, "b", as);
    EastValue *v = east_beast2_decode_full(V4_TWO_ARRAYS, sizeof V4_TWO_ARRAYS, type);
    CHECK(v != NULL, "v4 decode_full of two arrays failed");
    if (v) {
        check_held_once(east_struct_get_field_idx(v, 0), "decode_full");
        check_held_once(east_struct_get_field_idx(v, 1), "decode_full");
        east_value_release(v);
    }
    v = east_beast2_decode_auto(V4_TWO_ARRAYS, sizeof V4_TWO_ARRAYS);
    CHECK(v != NULL, "v4 decode_auto of two arrays failed");
    if (v) {
        check_held_once(east_struct_get_field_idx(v, 0), "decode_auto");
        check_held_once(east_struct_get_field_idx(v, 1), "decode_auto");
        east_value_release(v);
    }

    EastValue *fv = function_over(ASYNC_NODE, NULL, NULL);
    if (!fv) return;
    EastValue *ir = fv->data.function.compiled->source_ir;
    ByteBuffer *blob = east_beast2_encode_v4(ir, east_ir_type);
    CHECK(blob != NULL, "v4 encode of IR failed");
    if (blob) {
        EastValue *ir_value = NULL;
        IRNode *node = east_beast2_decode_ir(blob->data, blob->len, &ir_value, NULL);
        CHECK(node != NULL && ir_value != NULL, "v4 decode_ir failed");
        if (node) ir_node_release(node);
        if (ir_value) {
            /* The node's captures, a row of the table. */
            check_held_once(east_struct_get_field_idx(ir_value->data.variant.value, 2),
                            "decode_ir");
            east_value_release(ir_value);
        }
        byte_buffer_free(blob);
    }
    east_value_release(fv);
}

int main(void)
{
    east_type_of_type_init();

    test_v4_row_named_as_another_type();
    test_v4_key_named_elsewhere();
    test_v5_reference_to_another_type();
    test_v5_key_names_a_container_elsewhere();
    test_v5_projected_reference_to_another_type();
    test_function_ir_shape();
    test_closure_capturing_a_ref();
    test_v4_variant_under_a_wider_type();
    test_v4_decoders_release_rows();

    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("beast2 references: all checks passed\n");
    return 0;
}
