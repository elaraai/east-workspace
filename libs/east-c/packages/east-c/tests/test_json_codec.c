/*
 * JSON codec gate: what the JSON decoder and encoder do with documents and
 * values at the edges, where they used to write past a buffer, read a value
 * as a kind it is not, free a block twice, or take a document TypeScript
 * refuses.
 *
 *   - Messages quote whole names and whole entries: a field, a case or an
 *     entry of any length is written into a message sized for it.
 *   - A matrix's rows are all as wide as its first, as TypeScript requires;
 *     a Vector or Matrix of an element type no vector has is refused before
 *     anything is read.
 *   - A {"$ref"} names only a container read as the type its place reads,
 *     where TypeScript reads one (an Array, Set, Dict or Ref), never a key;
 *     a Ref is the place a reference to it names.
 *   - east_json_decode accepts exactly what east_json_decode_with_error does:
 *     integers and blobs in their written form, every struct field, a
 *     variant's value before or after its type.
 *   - A string's \u escapes are four hex digits, and its raw bytes are read as
 *     TypeScript's TextDecoder reads them.
 *
 * Run under ASan/LSan for the writes, frees and leaks it bounds.
 */
#include <east/checked.h>
#include <east/compat.h>
#include <east/serialization.h>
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

static void release_if(EastValue *v)
{
    if (v) east_value_release(v);
}

/* `n` copies of `c`. */
static char *repeat(char c, size_t n)
{
    char *s = malloc(n + 1);
    if (!s) return NULL;
    memset(s, c, n);
    s[n] = '\0';
    return s;
}

/* The message east_json_decode_with_error gives for `message` at `path`
 * ("" for none) under `type`, as TypeScript words it. */
static char *expected_error(const char *message, const char *path, EastType *type)
{
    char *printed = east_print_type(type);
    char *full =
        path[0] ? east_strfmt("Error occurred because %s at %s (line 1, col 1) while parsing value "
                              "of type \"%s\"",
                              message, path, printed ? printed : "?")
                : east_strfmt("Error occurred because %s (line 1, col 1) while parsing value of "
                              "type \"%s\"",
                              message, printed ? printed : "?");
    free(printed);
    return full;
}

/* Decodes `json` as `type`, expecting a refusal with `message` at `path`, and
 * the plain decoder to refuse it too. */
static void expect_refused(const char *json, EastType *type, const char *message, const char *path)
{
    char *error = NULL;
    EastValue *v = east_json_decode_with_error(json, type, &error);
    CHECK(v == NULL, "refused: %.80s", json);
    release_if(v);
    char *want = expected_error(message, path, type);
    CHECK(error && want && strcmp(error, want) == 0, "message for %.80s\n  got  %s\n  want %s",
          json, error ? error : "(none)", want ? want : "(none)");
    free(want);
    free(error);
    v = east_json_decode(json, type);
    CHECK(v == NULL, "the plain decoder refuses it too: %.80s", json);
    release_if(v);
}

/* Decodes `json` as `type` through both decoders, expecting both to accept it
 * and to agree; returns the decoded value (the caller releases it). */
static EastValue *expect_decoded(const char *json, EastType *type)
{
    char *error = NULL;
    EastValue *v = east_json_decode_with_error(json, type, &error);
    CHECK(v != NULL, "decoded: %.80s (%s)", json, error ? error : "no message");
    free(error);
    EastValue *plain = east_json_decode(json, type);
    CHECK(plain != NULL && (!v || east_value_equal(v, plain)),
          "the plain decoder decodes it alike: %.80s", json);
    release_if(plain);
    return v;
}

/* An input as the decoder harnesses take one: a line of East type text, then
 * the JSON decoded against it with east_json_decode_with_error. A type line
 * that no longer parses decodes nothing. */
static EastValue *decode_typed_input(const unsigned char *bytes, size_t len, char **error_out,
                                     bool *typed)
{
    *typed = false;
    *error_out = NULL;
    const unsigned char *nl = memchr(bytes, '\n', len);
    if (!nl) return NULL;
    size_t type_len = (size_t)(nl - bytes);
    char *type_text = malloc(type_len + 1);
    char *payload = malloc(len - type_len);
    EastValue *v = NULL;
    if (type_text && payload) {
        memcpy(type_text, bytes, type_len);
        type_text[type_len] = '\0';
        memcpy(payload, nl + 1, len - type_len - 1);
        payload[len - type_len - 1] = '\0';
        EastType *type = east_parse_type(type_text);
        *typed = type != NULL;
        if (type) v = east_json_decode_with_error(payload, type, error_out);
    }
    free(type_text);
    free(payload);
    return v;
}

/* ------------------------------------------------------------------ */
/*  Inputs found refused wrongly before                                */
/* ------------------------------------------------------------------ */

/* A Dict entry whose fields are long and not UTF-8, once written into a
 * message 128 bytes larger than its first field's name. */
static const unsigned char DICT_ENTRY_FIELD[] = {
    0x2e, 0x44, 0x69, 0x63, 0x74, 0x20, 0x28, 0x6b, 0x65, 0x79, 0x3d, 0x2e, 0x53, 0x74, 0x72,
    0x69, 0x6e, 0x67, 0x2c, 0x20, 0x76, 0x61, 0x6c, 0x75, 0x65, 0x3d, 0x2e, 0x46, 0x6c, 0x6f,
    0x61, 0x74, 0x29, 0x0a, 0x5b, 0x7b, 0x22, 0x61, 0x6f, 0x61, 0x74, 0x29, 0xe4, 0xe4, 0xe4,
    0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4,
    0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4,
    0xe4, 0xe4, 0xe4, 0xe4, 0x0a, 0x5b, 0x22, 0x2c, 0x22, 0xe6, 0x22, 0x2c, 0x22, 0x65, 0x3d,
    0x2e, 0x26, 0x46, 0x6c, 0x6f, 0x61, 0x74, 0x29, 0x0a, 0x5b, 0x22, 0x2c, 0x22, 0x65, 0x3d,
    0x2e, 0x0a, 0x5b, 0x22, 0x2c, 0x22, 0x65, 0x3d, 0x2e, 0x46, 0x6c, 0x22, 0x2c, 0x22, 0x62,
    0x22, 0x7d,
};

/* A Vector of Sets: elements of no size, once grown to nothing and freed
 * twice. */
static const unsigned char VECTOR_OF_SETS[] = {
    0x2e, 0x56, 0x65, 0x63, 0x74, 0x6f, 0x72, 0x20, 0x2e, 0x53, 0x65, 0x74, 0x2e, 0x46, 0x6c,
    0x6f, 0x61, 0x74, 0x0a, 0x5b, 0x5b, 0x32, 0x30, 0x30, 0x35, 0x2c, 0x30, 0x30, 0x30, 0x31,
    0x2c, 0x32, 0x30, 0x31, 0x2c, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x2c,
    0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30,
    0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x37, 0x35, 0x37, 0x39, 0x39, 0x33, 0x2c, 0x30, 0x30, 0x5d,
    0x2c, 0x5b, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x5d,
    0x2c, 0x5b, 0x30, 0x35, 0x2c, 0x30, 0x30, 0x30, 0x31, 0x2c, 0x32, 0x30, 0x31, 0x2c, 0x30,
    0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x2c, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c,
    0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x37,
    0x35, 0x37, 0x39, 0x33, 0x2c, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x30, 0x30,
    0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x35, 0x2c, 0x30, 0x30,
    0x30, 0x31, 0x2c, 0x32, 0x30, 0x31, 0x2c, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30,
    0x30, 0x2c, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30,
    0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x37, 0x35, 0x37, 0x39, 0x33, 0x2c, 0x30, 0x30,
    0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30,
    0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b,
    0x30, 0x37, 0x35, 0x37, 0x39, 0x33, 0x2c, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x2c, 0x2c,
    0x2c, 0x2c, 0x2c, 0x2c, 0x2c, 0x30,
};

static void test_found_inputs(void)
{
    char *error = NULL;
    bool typed;
    EastValue *v = decode_typed_input(DICT_ENTRY_FIELD, sizeof DICT_ENTRY_FIELD, &error, &typed);
    CHECK(typed && v == NULL, "an entry whose fields are not key and value is refused");
    release_if(v);
    free(error);

    /* A struct whose first field name does not parse once left a block
     * behind: an array of structs cut short, at each point. */
    const char *a_name[] = {"a"};
    EastType *a_type[] = {&east_integer_type};
    EastType *rows = east_array_type(east_struct_type(a_name, a_type, 1));
    const char *cut_short[] = {"[{", "[{5}]", "[{\"a\"", "[{\"a\":\"1\",}]"};
    for (size_t i = 0; i < sizeof cut_short / sizeof cut_short[0]; i++) {
        v = east_json_decode_with_error(cut_short[i], rows, &error);
        CHECK(v == NULL, "%s is refused, and leaves nothing behind", cut_short[i]);
        release_if(v);
        free(error);
        v = east_json_decode(cut_short[i], rows);
        CHECK(v == NULL, "%s is refused by the plain decoder too", cut_short[i]);
        release_if(v);
    }

    v = decode_typed_input(VECTOR_OF_SETS, sizeof VECTOR_OF_SETS, &error, &typed);
    CHECK(typed && v == NULL, "a Vector of Sets is refused");
    CHECK(error && strstr(error, "a Vector or Matrix element must be Float, Integer or Boolean"),
          "as an element type no vector has (%s)", error ? error : "no message");
    release_if(v);
    free(error);
}

/* ------------------------------------------------------------------ */
/*  Messages sized for their text                                      */
/* ------------------------------------------------------------------ */

static void test_long_messages(void)
{
    char *xs = repeat('x', 300);
    char *as = repeat('A', 400);
    char *fs = repeat('f', 320);
    char *zs = repeat('z', 300);
    if (!xs || !as || !fs || !zs) {
        CHECK(false, "test strings");
        goto done;
    }

    /* A Dict entry with a field neither key nor value, longer than the 64
     * bytes the name was once cut to and the 128 its message once had. */
    EastType *dict = east_dict_type(&east_string_type, &east_float_type);
    char *entry = east_strfmt("{\"key\":\"k\",\"value\":1.5,\"%s\":\"%s\"}", xs, as);
    char *json = east_strfmt("[%s]", entry);
    char *message = east_strfmt("unexpected field \"%s\" in Dict entry, got %s", xs, entry);
    expect_refused(json, dict, message, "[0]");
    free(entry);
    free(json);
    free(message);

    /* Without its key, and with another field: TypeScript names the missing
     * one first. */
    expect_refused("[{\"value\":1.5,\"other\":1}]", dict,
                   "expected object with key and value for Dict entry, got "
                   "{\"value\":1.5,\"other\":1}",
                   "[0]");
    expect_refused("[5]", dict, "expected object with key and value for Dict entry, got 5",
                   "[0]");

    /* A struct field the type lacks, named in full. */
    const char *a_name[] = {"a"};
    EastType *int_type[] = {&east_integer_type};
    EastType *small = east_struct_type(a_name, int_type, 1);
    json = east_strfmt("{\"%s\":1,\"a\":\"2\"}", xs);
    message = east_strfmt("unexpected field \"%s\" in Struct, got %s", xs, json);
    expect_refused(json, small, message, "");
    free(json);
    free(message);

    /* A field the document lacks, whose name is longer than the 223 bytes
     * its message once had room for. */
    const char *long_name[] = {fs};
    EastType *wide = east_struct_type(long_name, int_type, 1);
    message = east_strfmt("missing field \"%s\" in Struct, got {}", fs);
    expect_refused("{}", wide, message, "");
    free(message);

    /* A case the type lacks, named in full. */
    EastType *variant = east_variant_type(a_name, int_type, 1);
    json = east_strfmt("{\"type\":\"%s\",\"value\":\"1\"}", zs);
    message = east_strfmt("unknown variant type \"%s\", got %s", zs, json);
    expect_refused(json, variant, message, "");
    free(json);
    free(message);

    /* A failure deep inside is located by every step to it. */
    const char *b_name[] = {"b"};
    EastType *inner_types[] = {small};
    EastType *outer = east_struct_type(b_name, inner_types, 1);
    expect_refused("{\"b\":{\"a\":\"x\"}}", outer,
                   "expected string representing integer, got \"x\"", ".b.a");

done:
    free(xs);
    free(as);
    free(fs);
    free(zs);
}

/* ------------------------------------------------------------------ */
/*  Vectors and matrices                                               */
/* ------------------------------------------------------------------ */

static void test_matrices(void)
{
    EastType *m = east_matrix_type(&east_integer_type);

    /* A later row wider than the first: its elements once went past the
     * matrix the first row sized. */
    expect_refused("[[\"1\"],[\"1\",\"2\",\"3\",\"4\",\"5\",\"6\",\"7\",\"8\"]]", m,
                   "matrix row 1 has 8 columns, expected 1", "[1]");
    /* An empty first row: the matrix holds nothing to copy into. */
    expect_refused("[[],[\"1\"]]", m, "matrix row 1 has 1 columns, expected 0", "[1]");
    /* Narrower. */
    expect_refused("[[\"1\",\"2\"],[\"3\"]]", m, "matrix row 1 has 1 columns, expected 2", "[1]");
    /* A row that is no array, and an element that is no integer. */
    expect_refused("[[\"1\"],5]", m, "expected array for Matrix row, got 5", "[1]");
    expect_refused("[[\"1\",\"2\"],[\"3\",true]]", m,
                   "expected string representing integer, got true", "[1][1]");

    EastValue *v = expect_decoded("[[\"1\",\"2\"],[\"3\",\"4\"]]", m);
    CHECK(v && v->data.matrix.rows == 2 && v->data.matrix.cols == 2, "2 x 2 decodes");
    if (v) {
        int64_t *d = v->data.matrix.data;
        CHECK(d[0] == 1 && d[1] == 2 && d[2] == 3 && d[3] == 4, "row by row");
    }
    release_if(v);
    v = expect_decoded("[[],[]]", m);
    CHECK(v && v->data.matrix.rows == 2 && v->data.matrix.cols == 0, "2 x 0 decodes");
    release_if(v);
    v = expect_decoded("[]", m);
    CHECK(v && v->data.matrix.rows == 0 && v->data.matrix.cols == 0, "0 x 0 decodes");
    release_if(v);

    /* Element types no vector or matrix has, refused before anything is
     * read: 17 elements once grew the buffer to nothing and freed it twice,
     * 65 a matrix's. */
    EastType *of_null = east_vector_type(&east_null_type);
    char json[512] = "[";
    for (int i = 0; i < 17; i++)
        strcat(json, i ? ",null" : "null");
    strcat(json, "]");
    expect_refused(json, of_null, "a Vector or Matrix element must be Float, Integer or Boolean",
                   "");
    EastType *of_strings = east_matrix_type(&east_string_type);
    strcpy(json, "[[");
    for (int i = 0; i < 65; i++)
        strcat(json, i ? ",\"s\"" : "\"s\"");
    strcat(json, "]]");
    expect_refused(json, of_strings,
                   "a Vector or Matrix element must be Float, Integer or Boolean", "");

    EastType *floats = east_vector_type(&east_float_type);
    v = expect_decoded("[1.5,\"NaN\",\"-0.0\",3]", floats);
    CHECK(v && v->data.vector.len == 4, "a Vector<Float> decodes");
    release_if(v);
    expect_refused("[1.5,\"x\"]", floats,
                   "expected number or string representing special float value, got \"x\"", "[1]");
}

/* ------------------------------------------------------------------ */
/*  References                                                         */
/* ------------------------------------------------------------------ */

/* Struct { a: A, b: B } */
static EastType *pair_type(EastType *a, EastType *b)
{
    const char *names[] = {"a", "b"};
    EastType *types[] = {a, b};
    return east_struct_type(names, types, 2);
}

static EastValue *field(EastValue *s, size_t i)
{
    return s ? east_struct_get_field_idx(s, i) : NULL;
}

static void test_references(void)
{
    EastType *strings = east_array_type(&east_string_type);
    EastType *string_set = east_set_type(&east_string_type);
    EastType *ints = east_array_type(&east_integer_type);

    /* An Array named where a Set stands: once handed out as the Set. */
    expect_refused("{\"a\":[\"x\"],\"b\":{\"$ref\":\"1#a\"}}", pair_type(strings, string_set),
                   "reference 1#a names a value of another type", ".b");

    /* Named where its own type stands, it is the same container. */
    EastValue *v = expect_decoded("{\"a\":[\"x\"],\"b\":{\"$ref\":\"1#a\"}}", pair_type(strings, strings));
    CHECK(v && field(v, 0) == field(v, 1), "a reference is the container it names");
    release_if(v);

    /* Read as JavaScript's parseInt reads the count: white space, a sign, hex,
     * and no digit at all — from the root. */
    EastType *two_arrays = pair_type(ints, ints);
    const char *named[] = {" 1#a", "+1#a", "0x1#a", "#a"};
    for (size_t i = 0; i < sizeof named / sizeof named[0]; i++) {
        char *json = east_strfmt("{\"a\":[\"1\"],\"b\":{\"$ref\":\"%s\"}}", named[i]);
        v = expect_decoded(json, two_arrays);
        CHECK(v && field(v, 0) == field(v, 1), "\"%s\" names a", named[i]);
        release_if(v);
        free(json);
    }
    /* -0 climbs no steps, as parseInt's -0 is no less than 0: b's own place,
     * which holds nothing yet. */
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"-0#a\"}}", two_arrays,
                   "undefined reference -0#a", ".b");
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"-1#a\"}}", two_arrays,
                   "invalid reference -1#a", ".b");
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"2#a\"}}", two_arrays,
                   "invalid reference 2#a", ".b");
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"99999999999999999999999#a\"}}", two_arrays,
                   "invalid reference 99999999999999999999999#a", ".b");
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"1a\"}}", two_arrays, "invalid reference 1a",
                   ".b");
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"1#c\"}}", two_arrays,
                   "undefined reference 1#c", ".b");
    /* A place that holds no container. */
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"1#a/0\"}}", two_arrays,
                   "undefined reference 1#a/0", ".b");

    /* A name with "/" and "~" in it, escaped as RFC 6901 says. */
    const char *odd_names[] = {"x/y~z", "b"};
    EastType *odd_types[] = {ints, ints};
    EastType *odd = east_struct_type(odd_names, odd_types, 2);
    v = expect_decoded("{\"x/y~z\":[\"1\"],\"b\":{\"$ref\":\"1#x~1y~0z\"}}", odd);
    CHECK(v && field(v, 0) == field(v, 1), "an escaped name names its field");
    release_if(v);

    /* A Ref is the place a reference to it names: the Ref, not its value. */
    EastType *int_ref = east_ref_type(&east_integer_type);
    v = expect_decoded("{\"a\":[\"1\"],\"b\":{\"$ref\":\"1#a\"}}", pair_type(int_ref, int_ref));
    CHECK(v && field(v, 1) && field(v, 1)->kind == EAST_VAL_REF && field(v, 0) == field(v, 1),
          "a reference to a Ref is that Ref");
    release_if(v);

    /* A container read as a Ref's value stands in the Ref's place, as in
     * TypeScript: it is what a reference there names. */
    EastType *ref_ints = east_ref_type(ints);
    v = expect_decoded("{\"a\":[[\"1\"]],\"b\":{\"$ref\":\"1#a\"}}", pair_type(ref_ints, ints));
    CHECK(v && field(v, 0) && field(v, 1) == field(v, 0)->data.ref.value,
          "a reference to a Ref's place, where an Array stands, is its Array");
    release_if(v);
    expect_refused("{\"a\":[[\"1\"]],\"b\":{\"$ref\":\"1#a\"}}", pair_type(ref_ints, ref_ints),
                   "reference 1#a names a value of another type", ".b");

    /* A struct is never named: TypeScript reads no reference there. */
    const char *x_name[] = {"x"};
    EastType *x_type[] = {&east_integer_type};
    EastType *xs = east_struct_type(x_name, x_type, 1);
    expect_refused("{\"a\":{\"x\":\"1\"},\"b\":{\"$ref\":\"1#a\"}}", pair_type(xs, xs),
                   "unexpected field \"$ref\" in Struct, got {\"$ref\":\"1#a\"}", ".b");

    /* A Set's elements are its keys, where no reference is read — even of a
     * Set of Arrays, which no TypeScript type is. */
    EastType *set_of_arrays = east_set_type(ints);
    expect_refused("[[\"1\"],{\"$ref\":\"1#0\"}]", set_of_arrays,
                   "expected array, got {\"$ref\":\"1#0\"}", "[1]");

    /* TypeScript's own encoding of a recursive value sharing an array three
     * ways (json.spec.ts) decodes to the one array, shared. */
    EastType *node = east_recursive_type_new();
    const char *node_names[] = {"value", "children", "metadata"};
    EastType *node_types[] = {&east_integer_type, east_array_type(node), strings};
    east_recursive_type_set(node, east_struct_type(node_names, node_types, 3));
    v = expect_decoded("{\"value\":\"1\",\"children\":[{\"value\":\"2\",\"children\":[],"
                       "\"metadata\":[\"tag1\",\"tag2\"]},{\"value\":\"3\",\"children\":[],"
                       "\"metadata\":{\"$ref\":\"2#0/metadata\"}}],\"metadata\":{\"$ref\":"
                       "\"1#children/0/metadata\"}}",
                       node);
    EastValue *children = field(v, 1);
    if (v && children && children->data.array.len == 2) {
        EastValue *shared = field(children->data.array.items[0], 2);
        CHECK(field(v, 2) == shared && field(children->data.array.items[1], 2) == shared,
              "the three metadata arrays are one");
    } else {
        CHECK(false, "the shared tree decodes");
    }
    release_if(v);
}

/* ------------------------------------------------------------------ */
/*  One acceptance for both decoders                                   */
/* ------------------------------------------------------------------ */

static void test_one_acceptance(void)
{
    /* Integers and blobs only in their written form. */
    expect_refused("\"abc\"", &east_integer_type, "expected string representing integer, got \"abc\"",
                   "");
    expect_refused("\"007\"", &east_integer_type, "expected string representing integer, got \"007\"",
                   "");
    expect_refused("\"9223372036854775808\"", &east_integer_type,
                   "integer out of range (must be 64-bit signed), got \"9223372036854775808\"", "");
    EastValue *v = expect_decoded("\"-9223372036854775808\"", &east_integer_type);
    CHECK(v && v->data.integer == INT64_MIN, "the least integer decodes");
    release_if(v);

    expect_refused("\"0xzz\"", &east_blob_type, "invalid hex string, got \"0xzz\"", "");
    expect_refused("\"0x0\"", &east_blob_type, "invalid hex string, got \"0x0\"", "");
    expect_refused("\"abcd\"", &east_blob_type, "expected hex string starting with 0x, got \"abcd\"",
                   "");
    v = expect_decoded("\"0xAbcD\"", &east_blob_type);
    CHECK(v && v->data.blob.len == 2 && v->data.blob.data[0] == 0xAB && v->data.blob.data[1] == 0xCD,
          "hex of either case decodes");
    release_if(v);

    /* Every field: one missing is refused, not made null. */
    const char *names[] = {"a", "b"};
    EastType *types[] = {&east_integer_type, &east_string_type};
    EastType *s = east_struct_type(names, types, 2);
    expect_refused("{\"a\":\"1\"}", s, "missing field \"b\" in Struct, got {\"a\":\"1\"}", "");
    /* A field written twice keeps the last, as JSON.parse does, and the first
     * is let go. */
    v = expect_decoded("{\"a\":\"1\",\"b\":\"x\",\"a\":\"2\"}", s);
    CHECK(v && field(v, 0)->data.integer == 2, "the last of a field written twice stands");
    release_if(v);
    /* A field whose value does not parse fails the struct. */
    expect_refused("{\"a\":\"1\",\"b\":5}", s, "expected string, got 5", ".b");

    /* A variant's value before its type, and a case the type lacks. */
    const char *cases[] = {"num", "text"};
    EastType *case_types[] = {&east_integer_type, &east_string_type};
    EastType *variant = east_variant_type(cases, case_types, 2);
    v = expect_decoded("{\"value\":\"7\",\"type\":\"num\"}", variant);
    CHECK(v && strcmp(east_variant_case_name(v), "num") == 0 && v->data.variant.value &&
              v->data.variant.value->kind == EAST_VAL_INTEGER &&
              v->data.variant.value->data.integer == 7,
          "a value before its type is read as the case it names");
    release_if(v);
    v = expect_decoded("{\"type\":\"text\",\"other\":[1,2],\"value\":\"t\"}", variant);
    CHECK(v && strcmp(east_variant_case_name(v), "text") == 0, "another field is passed over");
    release_if(v);
    expect_refused("{\"type\":\"middle\",\"value\":null}", variant,
                   "unknown variant type \"middle\", got {\"type\":\"middle\",\"value\":null}", "");
    expect_refused("{\"type\":5,\"value\":null}", variant,
                   "unknown variant type \"5\", got {\"type\":5,\"value\":null}", "");
    expect_refused("{\"type\":\"num\"}", variant,
                   "expected object with type and value for Variant, got {\"type\":\"num\"}", "");
    expect_refused("{\"value\":\"x\",\"type\":\"num\"}", variant,
                   "expected string representing integer, got \"x\"", ".num");

    /* Values before their types, nested: each is passed over once and read
     * once. */
    EastType *tree = east_recursive_type_new();
    const char *tree_cases[] = {"leaf", "node"};
    EastType *tree_types[] = {&east_integer_type, tree};
    east_recursive_type_set(tree, east_variant_type(tree_cases, tree_types, 2));
    v = expect_decoded("{\"value\":{\"value\":{\"value\":\"7\",\"type\":\"leaf\"},\"type\":\"node\"},"
                       "\"type\":\"node\"}",
                       tree);
    EastValue *at = v;
    for (int i = 0; i < 2 && at; i++) {
        CHECK(strcmp(east_variant_case_name(at), "node") == 0, "level %d is a node", i);
        at = at->data.variant.value;
    }
    CHECK(at && strcmp(east_variant_case_name(at), "leaf") == 0 &&
              at->data.variant.value->data.integer == 7,
          "the innermost is the leaf 7");
    release_if(v);

    /* A Ref holds exactly one entry. */
    EastType *int_ref = east_ref_type(&east_integer_type);
    expect_refused("[\"1\",\"2\"]", int_ref, "expected array with 1 entry, got [\"1\",\"2\"]", "");
    expect_refused("[]", int_ref, "expected array with 1 entry, got []", "");
}

/* ------------------------------------------------------------------ */
/*  Strings                                                            */
/* ------------------------------------------------------------------ */

static void expect_string(const char *json, const char *bytes, size_t len)
{
    EastValue *v = expect_decoded(json, &east_string_type);
    CHECK(v && v->data.string.len == len && memcmp(v->data.string.data, bytes, len) == 0,
          "%s decodes to the bytes expected (%zu of them, got %zu)", json, len,
          v ? v->data.string.len : 0);
    release_if(v);
}

static void test_strings(void)
{
    /* \u is four hex digits; a sign, a space or too few is no escape. */
    const char *bad[] = {"\"\\u-001\"", "\"\\uZZZZ\"", "\"\\u 12a\"", "\"\\u12\"",
                         "\"\\ud800\\u12\""};
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++) {
        EastValue *v = east_json_decode(bad[i], &east_string_type);
        CHECK(v == NULL, "%s is refused", bad[i]);
        release_if(v);
    }
    expect_string("\"\\u00e9\"", "\xC3\xA9", 2);
    expect_string("\"\\ud83d\\ude00\"", "\xF0\x9F\x98\x80", 4); /* a pair is one code point */
    expect_string("\"\\ud800x\"", "\xED\xA0\x80x", 4);           /* a lone half as JS holds it */
}

/* Raw bytes that are not UTF-8, read as TextDecoder reads them: each maximal
 * ill-formed part becomes U+FFFD. */
static void test_raw_bytes(void)
{
    expect_string("\"\xC3\xA9\"", "\xC3\xA9", 2);
    expect_string("\"\xE4\xE4\"", "\xEF\xBF\xBD\xEF\xBF\xBD", 6);
    expect_string("\"a\xE2\x82\"", "a\xEF\xBF\xBD", 4);
    expect_string("\"\xC0\xAF\"", "\xEF\xBF\xBD\xEF\xBF\xBD", 6);
    expect_string("\"\xED\xA0\x80\"", "\xEF\xBF\xBD\xEF\xBF\xBD\xEF\xBF\xBD", 9);
    expect_string("\"\xF0\x9F\x98\x80\"", "\xF0\x9F\x98\x80", 4);
    expect_string("\"\xE2\x82\\n\"", "\xEF\xBF\xBD\n", 4);
}

int main(void)
{
    test_found_inputs();
    test_long_messages();
    test_matrices();
    test_references();
    test_one_acceptance();
    test_strings();
    test_raw_bytes();
    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("JSON codec gate: all checks passed\n");
    return 0;
}
