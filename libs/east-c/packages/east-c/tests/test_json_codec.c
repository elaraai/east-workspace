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
 *   - A text is one JSON document, as JSON.parse takes it, or it is refused,
 *     saying what is wrong and where: numbers and strings in JSON's grammar,
 *     in what is passed over too, and nothing after it (#2107).
 *   - A string's \u escapes are four hex digits, half a surrogate pair reads as
 *     U+FFFD, and its raw bytes are read as TypeScript's TextDecoder reads them.
 *   - The encoder writes a value as the kind its type says, a variant under
 *     its case's name in that type, a container held twice — or by itself —
 *     as TypeScript's {"$ref"}, and nothing deeper than the decoders read.
 *
 * Run under ASan/LSan for the writes, frees and leaks it bounds.
 */
#include <east/checked.h>
#include <east/compat.h>
#include <east/serialization.h>
#include <east/types.h>
#include <east/values.h>

#include <math.h>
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

/* The JSON array of `n` copies of `item`, n at least 1. */
static char *array_of(const char *item, size_t n)
{
    size_t len = strlen(item);
    char *s = malloc(n * (len + 1) + 2); /* the items, a comma between two, [ ] and NUL */
    if (!s) return NULL;
    size_t at = 0;
    for (size_t i = 0; i < n; i++) {
        s[at++] = i ? ',' : '[';
        memcpy(s + at, item, len);
        at += len;
    }
    s[at++] = ']';
    s[at] = '\0';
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
    0x2e, 0x44, 0x69, 0x63, 0x74, 0x20, 0x28, 0x6b, 0x65, 0x79, 0x3d, 0x2e, 0x53, 0x74, 0x72, 0x69,
    0x6e, 0x67, 0x2c, 0x20, 0x76, 0x61, 0x6c, 0x75, 0x65, 0x3d, 0x2e, 0x46, 0x6c, 0x6f, 0x61, 0x74,
    0x29, 0x0a, 0x5b, 0x7b, 0x22, 0x61, 0x6f, 0x61, 0x74, 0x29, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4,
    0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4,
    0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0xe4, 0x0a,
    0x5b, 0x22, 0x2c, 0x22, 0xe6, 0x22, 0x2c, 0x22, 0x65, 0x3d, 0x2e, 0x26, 0x46, 0x6c, 0x6f, 0x61,
    0x74, 0x29, 0x0a, 0x5b, 0x22, 0x2c, 0x22, 0x65, 0x3d, 0x2e, 0x0a, 0x5b, 0x22, 0x2c, 0x22, 0x65,
    0x3d, 0x2e, 0x46, 0x6c, 0x22, 0x2c, 0x22, 0x62, 0x22, 0x7d,
};

/* A Vector of Sets: elements of no size, once grown to nothing and freed
 * twice. */
static const unsigned char VECTOR_OF_SETS[] = {
    0x2e, 0x56, 0x65, 0x63, 0x74, 0x6f, 0x72, 0x20, 0x2e, 0x53, 0x65, 0x74, 0x2e, 0x46, 0x6c, 0x6f,
    0x61, 0x74, 0x0a, 0x5b, 0x5b, 0x32, 0x30, 0x30, 0x35, 0x2c, 0x30, 0x30, 0x30, 0x31, 0x2c, 0x32,
    0x30, 0x31, 0x2c, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x2c, 0x30, 0x30, 0x30,
    0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b,
    0x30, 0x37, 0x35, 0x37, 0x39, 0x39, 0x33, 0x2c, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30,
    0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x35, 0x2c, 0x30,
    0x30, 0x30, 0x31, 0x2c, 0x32, 0x30, 0x31, 0x2c, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30,
    0x30, 0x2c, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30,
    0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x37, 0x35, 0x37, 0x39, 0x33, 0x2c, 0x30, 0x30, 0x5d, 0x2c,
    0x5b, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b,
    0x30, 0x35, 0x2c, 0x30, 0x30, 0x30, 0x31, 0x2c, 0x32, 0x30, 0x31, 0x2c, 0x30, 0x30, 0x31, 0x30,
    0x30, 0x30, 0x30, 0x30, 0x30, 0x2c, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31,
    0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x37, 0x35, 0x37, 0x39, 0x33, 0x2c,
    0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30,
    0x30, 0x5d, 0x2c, 0x5b, 0x30, 0x30, 0x31, 0x30, 0x30, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x5b,
    0x30, 0x37, 0x35, 0x37, 0x39, 0x33, 0x2c, 0x30, 0x30, 0x30, 0x30, 0x5d, 0x2c, 0x2c, 0x2c, 0x2c,
    0x2c, 0x2c, 0x2c, 0x2c, 0x30,
};

/* `len` bytes are refused as no JSON, in the words `why`, at that place; and
 * without a message too. */
static void expect_not_json(const char *json, size_t len, EastType *type, const char *why,
                            size_t line, size_t column)
{
    char *error = NULL;
    EastValue *v = east_json_decode_len(json, len, type, &error);
    CHECK(v == NULL, "refused: %.80s", json);
    release_if(v);
    char *printed = east_print_type(type);
    char *want = east_strfmt("Error occurred because %s (line %zu, col %zu) while parsing value of "
                             "type \"%s\"",
                             why, line, column, printed ? printed : "?");
    CHECK(error && want && strcmp(error, want) == 0, "message for %.80s\n  got  %s\n  want %s",
          json, error ? error : "(none)", want ? want : "(none)");
    free(printed);
    free(want);
    free(error);
    v = east_json_decode_len(json, len, type, NULL);
    CHECK(v == NULL, "refused with no message wanted: %.80s", json);
    release_if(v);
}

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

    /* Its type line names a Vector of Sets, which the type parser refuses, as
     * TypeScript's VectorType does: the type is built here, so what is read is
     * the decoder's own refusal of the document after the line. That is no
     * JSON — its numbers have leading zeros — and one that is, is refused for
     * its type. */
    const unsigned char *line_end = memchr(VECTOR_OF_SETS, '\n', sizeof VECTOR_OF_SETS);
    size_t at = line_end ? (size_t)(line_end + 1 - VECTOR_OF_SETS) : sizeof VECTOR_OF_SETS;
    EastType *vector_of_sets = east_vector_type(east_set_type(&east_float_type));
    CHECK(vector_of_sets != NULL, "a Vector of Sets");
    if (vector_of_sets) {
        expect_not_json((const char *)VECTOR_OF_SETS + at, sizeof VECTOR_OF_SETS - at,
                        vector_of_sets, "expected \",\" or \"]\" in array", 1, 9);
        expect_refused("[[2005,1,201],[7]]", vector_of_sets,
                       "a Vector or Matrix element must be Float, Integer or Boolean", "");
    }
}

/* ------------------------------------------------------------------ */
/*  JSON's grammar                                                     */
/* ------------------------------------------------------------------ */

static void test_grammar(void)
{
    static const struct {
        const char *text;
        const char *why;
        size_t line, column;
    } bad[] = {
        {"", "unexpected end of document", 1, 1},
        {" \n ", "unexpected end of document", 2, 2},
        {"[1,2]]", "unexpected text after the document", 1, 6},
        {"[1]\n[2]", "unexpected text after the document", 2, 1},
        {"[1] <html>", "unexpected text after the document", 1, 5},
        {"[1,000]", "expected \",\" or \"]\" in array", 1, 5},
        {"[1,]", "unexpected character", 1, 4},
        {"[1", "unexpected end of document", 1, 3},
        {"[1}", "expected \",\" or \"]\" in array", 1, 3},
        {"[-]", "expected a digit after \"-\"", 1, 3},
        {"[1.]", "expected a digit after the decimal point", 1, 4},
        {"[1e+]", "expected a digit in the exponent", 1, 5},
        {"[+1]", "unexpected character", 1, 2},
        {"[NaN]", "unexpected character", 1, 2},
        {"[\"\xF0\x9F\x98\x80\", x]", "unexpected character", 1, 8}, /* an emoji is two columns */
        {"{\"a\":1,}", "expected a field name", 1, 8},
        {"{\"a\" 1}", "expected \":\" after a field name", 1, 6},
        {"{\"a\":1]", "expected \",\" or \"}\" in object", 1, 7},
        {"[\"C:\\dir\"]", "invalid escape in string", 1, 5},
        {"[\"\\u12\"]", "invalid \\u escape in string", 1, 3},
        {"[\"a\tb\"]", "unescaped control character in string", 1, 4},
        {"[\"a", "unexpected end of document", 1, 4},
        {"\xEF\xBB\xBF[1]", "unexpected character", 1, 1}, /* a byte-order mark is no space */
    };
    EastType *floats = east_array_type(&east_float_type);
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; i++)
        expect_not_json(bad[i].text, strlen(bad[i].text), floats, bad[i].why, bad[i].line,
                        bad[i].column);

    /* Read at its length: a NUL is a character, not the end. */
    expect_not_json("[1]\0", 4, floats, "unexpected text after the document", 1, 4);
    EastValue *v = east_json_decode_len("[1][2]", 3, floats, NULL);
    CHECK(v && east_array_len(v) == 1, "three of the six bytes are a document");
    release_if(v);

    /* Numbers of any length are read in full. */
    char *zeros = repeat('0', 300);
    char *text =
        zeros ? east_strfmt("[1%.200s,0.%s1,1%se-300,1e400,-0]", zeros, zeros, zeros) : NULL;
    v = text ? expect_decoded(text, floats) : NULL;
    CHECK(v && east_array_len(v) == 5, "five numbers");
    if (v && east_array_len(v) == 5) {
        double want[5] = {1e200, 1e-301, 1.0, INFINITY, -0.0};
        for (size_t i = 0; i < 5; i++) {
            EastValue *number = east_float(want[i]);
            EastValue *got = east_array_get(v, i);
            CHECK(number && east_value_equal(got, number), "number %zu reads as %.17g", i,
                  got->data.float64);
            release_if(number);
        }
    }
    release_if(v);
    free(text);
    free(zeros);

    /* Any nesting is JSON, past what the check keeps in place; how much of it
     * is read is the decoder's bound. */
    char *open = repeat('[', 100000);
    char *close = repeat(']', 100000);
    text = open && close ? east_strfmt("%s%s", open, close) : NULL;
    if (text) {
        char *why = NULL;
        v = east_json_decode_len(text, 200000, floats, &why);
        CHECK(!v && why && strstr(why, "representing special float value"),
              "100,000 levels are JSON, of another type: %.120s", why ? why : "(no message)");
        release_if(v);
        free(why);
        v = east_json_decode_len(text, 199999, floats, &why);
        CHECK(!v && why && strstr(why, "unexpected end of document (line 1, col 200000)"),
              "and one bracket fewer are not: %.120s", why ? why : "(no message)");
        release_if(v);
        free(why);
    }
    free(text);
    free(open);
    free(close);

    /* What a Variant passes over is held to it too. */
    const char *case_names[] = {"no", "yes"};
    EastType *case_types[] = {&east_null_type, &east_integer_type};
    EastType *choice = east_variant_type(case_names, case_types, 2);
    v = expect_decoded("{\"x\":[1,{\"y\":[]}],\"type\":\"yes\",\"value\":\"1\"}", choice);
    release_if(v);
    const char *skipped = "{\"x\":[01],\"type\":\"yes\",\"value\":\"1\"}";
    expect_not_json(skipped, strlen(skipped), choice, "expected \",\" or \"]\" in array", 1, 8);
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
    expect_refused("[5]", dict, "expected object with key and value for Dict entry, got 5", "[0]");

    /* A struct field the type lacks, named in full. */
    const char *a_name[] = {"a"};
    EastType *int_type[] = {&east_integer_type};
    EastType *struct_a = east_struct_type(a_name, int_type, 1);
    json = east_strfmt("{\"%s\":1,\"a\":\"2\"}", xs);
    message = east_strfmt("unexpected field \"%s\" in Struct, got %s", xs, json);
    expect_refused(json, struct_a, message, "");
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
    EastType *inner_types[] = {struct_a};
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
    char *nulls = array_of("null", 17);
    EastType *of_strings = east_matrix_type(&east_string_type);
    char *row = array_of("\"s\"", 65);
    char *rows = row ? array_of(row, 1) : NULL;
    CHECK(nulls && rows, "a Vector's and a Matrix's documents");
    if (nulls)
        expect_refused(nulls, of_null,
                       "a Vector or Matrix element must be Float, Integer or Boolean", "");
    if (rows)
        expect_refused(rows, of_strings,
                       "a Vector or Matrix element must be Float, Integer or Boolean", "");
    free(nulls);
    free(row);
    free(rows);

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
    EastValue *v =
        expect_decoded("{\"a\":[\"x\"],\"b\":{\"$ref\":\"1#a\"}}", pair_type(strings, strings));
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
    expect_refused("{\"a\":[\"1\"],\"b\":{\"$ref\":\"2#a\"}}", two_arrays, "invalid reference 2#a",
                   ".b");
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
    expect_refused("\"abc\"", &east_integer_type,
                   "expected string representing integer, got \"abc\"", "");
    expect_refused("\"007\"", &east_integer_type,
                   "expected string representing integer, got \"007\"", "");
    expect_refused("\"9223372036854775808\"", &east_integer_type,
                   "integer out of range (must be 64-bit signed), got \"9223372036854775808\"", "");
    EastValue *v = expect_decoded("\"-9223372036854775808\"", &east_integer_type);
    CHECK(v && v->data.integer == INT64_MIN, "the least integer decodes");
    release_if(v);

    expect_refused("\"0xzz\"", &east_blob_type, "invalid hex string, got \"0xzz\"", "");
    expect_refused("\"0x0\"", &east_blob_type, "invalid hex string, got \"0x0\"", "");
    expect_refused("\"abcd\"", &east_blob_type,
                   "expected hex string starting with 0x, got \"abcd\"", "");
    v = expect_decoded("\"0xAbcD\"", &east_blob_type);
    CHECK(v && v->data.blob.len == 2 && v->data.blob.data[0] == 0xAB &&
              v->data.blob.data[1] == 0xCD,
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
    v = expect_decoded(
        "{\"value\":{\"value\":{\"value\":\"7\",\"type\":\"leaf\"},\"type\":\"node\"},"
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
    /* Half a pair is no character: U+FFFD, so the String is valid UTF-8. */
    expect_string("\"\\ud800x\"", "\xEF\xBF\xBDx", 4);
    expect_string("\"\\ude00\"", "\xEF\xBF\xBD", 3);
    expect_string("\"\\ud83d\\ud83d\\ude00\"", "\xEF\xBF\xBD\xF0\x9F\x98\x80", 7);
    expect_string("\"\\ud800\\u0041\"", "\xEF\xBF\xBD\x41", 4);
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

/* ------------------------------------------------------------------ */
/*  The encoder                                                        */
/* ------------------------------------------------------------------ */

/* Encodes `value` as `type`, expecting exactly `want` (NULL: a refusal). */
static void expect_encoded(EastValue *value, EastType *type, const char *want, const char *what)
{
    char *json = east_json_encode(value, type);
    if (want)
        CHECK(json && strcmp(json, want) == 0, "%s\n  got  %s\n  want %s", what,
              json ? json : "(refused)", want);
    else
        CHECK(json == NULL, "%s is refused (got %s)", what, json ? json : "");
    free(json);
}

static EastValue *int_array(const int64_t *items, size_t n)
{
    EastValue *arr = east_array_new(&east_integer_type);
    for (size_t i = 0; arr && i < n; i++) {
        EastValue *v = east_integer(items[i]);
        east_array_push(arr, v);
        east_value_release(v);
    }
    return arr;
}

static void test_encoder_kinds(void)
{
    /* A value built as a narrower variant: its index counts that type's
     * cases, so under the wider type it once named another case, an Array,
     * and an Integer was read as one. */
    const char *narrow_cases[] = {"b"};
    EastType *narrow_types[] = {&east_integer_type};
    EastType *narrow = east_variant_type(narrow_cases, narrow_types, 1);
    const char *wide_cases[] = {"a", "b"};
    EastType *wide_types[] = {east_array_type(&east_integer_type), &east_integer_type};
    EastType *wide = east_variant_type(wide_cases, wide_types, 2);
    EastValue *five = east_integer(5);
    EastValue *b = east_variant_new("b", five, narrow);
    CHECK(b && b->data.variant.case_idx == 0, "b is case 0 of the narrow type");
    expect_encoded(b, wide, "{\"type\":\"b\",\"value\":\"5\"}", "a narrower variant");
    expect_encoded(b, narrow, "{\"type\":\"b\",\"value\":\"5\"}", "the same in its own type");
    const char *other_cases[] = {"c"};
    EastType *other = east_variant_type(other_cases, narrow_types, 1);
    EastValue *c = east_variant_new("c", five, other);
    expect_encoded(c, wide, NULL, "a variant whose case the type lacks");
    release_if(b);
    release_if(c);

    /* Each container read as the kind its type says, or refused. */
    expect_encoded(five, east_array_type(&east_integer_type), NULL, "an Integer as an Array");
    expect_encoded(five, east_dict_type(&east_string_type, &east_integer_type), NULL,
                   "an Integer as a Dict");
    const char *f_name[] = {"f"};
    EastType *f_type[] = {&east_integer_type};
    expect_encoded(five, east_struct_type(f_name, f_type, 1), NULL, "an Integer as a Struct");
    expect_encoded(five, wide, NULL, "an Integer as a Variant");
    EastValue *bools = east_vector_new(&east_boolean_type, 3);
    expect_encoded(bools, east_vector_type(&east_float_type), NULL,
                   "a Boolean vector as a Float one");
    expect_encoded(bools, east_vector_type(&east_boolean_type), "[false,false,false]",
                   "a Boolean vector as itself");
    release_if(bools);
    east_value_release(five);

    /* Floats as TypeScript writes them: the range tested before the
     * conversion, and -0.0 in a vector as anywhere else. */
    const double floats[] = {1e300, 9007199254740992.0, -9007199254740994.0, 0.5, -0.0, 3.0};
    EastValue *fv = east_vector_new(&east_float_type, 6);
    if (fv) memcpy(fv->data.vector.data, floats, sizeof floats);
    expect_encoded(fv, east_vector_type(&east_float_type),
                   "[1e+300,9007199254740992,-9007199254740994,0.5,\"-0.0\",3]", "floats");
    release_if(fv);

    /* A string's escapes, between runs that need none. */
    EastValue *text = east_string_len("a\"b\\c\n\x01\xC3\xA9z", 10);
    expect_encoded(text, &east_string_type, "\"a\\\"b\\\\c\\n\\u0001\xC3\xA9z\"", "escapes");
    release_if(text);

    /* A paged collection is written as the collection it pages. */
    EastType *set_type = east_set_type(&east_integer_type);
    EastValue *set = east_set_new(&east_integer_type);
    for (int i = 0; i < 300; i++) { /* past the small store: a tree, read in order once */
        EastValue *k = east_integer(299 - i);
        east_set_insert(set, k);
        east_value_release(k);
    }
    char *eager = east_json_encode(set, set_type);
    ByteBuffer *blob = east_beast2_encode_paged(set, set_type, EAST_BEAST2_CODEC_NONE);
    EastValue *paged = NULL;
    if (blob) {
        uint8_t *data = malloc(blob->len);
        if (data) {
            memcpy(data, blob->data, blob->len);
            paged = east_beast2_open_paged(data, blob->len, set_type);
            if (!paged) free(data);
        }
        byte_buffer_free(blob);
    }
    CHECK(paged && paged->kind == EAST_VAL_PAGED, "the set opens paged");
    char *lazily = paged ? east_json_encode(paged, set_type) : NULL;
    CHECK(eager && lazily && strcmp(eager, lazily) == 0, "a paged set is written as the set");
    CHECK(eager && strncmp(eager, "[\"0\",\"1\",\"2\",", 12) == 0, "in order (%.20s)",
          eager ? eager : "");
    free(eager);
    free(lazily);
    release_if(paged);
    release_if(set);
}

static void test_encoder_references(void)
{
    /* TypeScript's own expectations (json.spec.ts): an array shared three
     * ways is written once, then referred to from each other place. */
    EastType *strings = east_array_type(&east_string_type);
    EastType *node = east_recursive_type_new();
    const char *names[] = {"value", "children", "metadata"};
    EastType *types[] = {&east_integer_type, east_array_type(node), strings};
    EastType *node_struct = east_struct_type(names, types, 3);
    east_recursive_type_set(node, node_struct);

    EastValue *shared = east_array_new(&east_string_type);
    EastValue *tag1 = east_string("tag1");
    EastValue *tag2 = east_string("tag2");
    east_array_push(shared, tag1);
    east_array_push(shared, tag2);
    EastValue *leaves[2];
    for (int i = 0; i < 2; i++) {
        EastValue *n = east_integer(2 + i);
        EastValue *none = east_array_new(node);
        EastValue *fields[] = {n, none, shared};
        leaves[i] = east_struct_new(names, fields, 3, node_struct);
        east_value_release(n);
        east_value_release(none);
    }
    EastValue *children = east_array_new(node);
    east_array_push(children, leaves[0]);
    east_array_push(children, leaves[1]);
    EastValue *one = east_integer(1);
    EastValue *root_fields[] = {one, children, shared};
    EastValue *root = east_struct_new(names, root_fields, 3, node_struct);
    const char *want =
        "{\"value\":\"1\",\"children\":[{\"value\":\"2\",\"children\":[],\"metadata\":"
        "[\"tag1\",\"tag2\"]},{\"value\":\"3\",\"children\":[],\"metadata\":{\"$ref\":"
        "\"2#0/metadata\"}}],\"metadata\":{\"$ref\":\"1#children/0/metadata\"}}";
    expect_encoded(root, node, want, "an array shared three ways");
    /* And read back, the three are one again. */
    char *json = east_json_encode(root, node);
    EastValue *back = json ? east_json_decode(json, node) : NULL;
    CHECK(back && east_value_equal(back, root), "it reads back equal");
    if (back) {
        EastValue *kids = field(back, 1);
        CHECK(kids && field(back, 2) == field(kids->data.array.items[0], 2) &&
                  field(back, 2) == field(kids->data.array.items[1], 2),
              "and shared");
    }
    release_if(back);
    free(json);
    east_value_release(root);
    east_value_release(one);
    east_value_release(children);
    east_value_release(leaves[0]);
    east_value_release(leaves[1]);
    east_value_release(tag1);
    east_value_release(tag2);

    /* Names with "/" and "~" are escaped in a reference (json.spec.ts). */
    EastType *ints = east_array_type(&east_integer_type);
    const char *odd_names[] = {"field/with/slashes", "field~with~tildes", "normal", "children"};
    EastType *odd = east_recursive_type_new();
    EastType *odd_types[] = {&east_integer_type, &east_integer_type, ints, east_array_type(odd)};
    EastType *odd_struct = east_struct_type(odd_names, odd_types, 4);
    east_recursive_type_set(odd, odd_struct);
    const int64_t three[] = {1, 2, 3};
    EastValue *normal = int_array(three, 3);
    EastValue *i1 = east_integer(1), *i2 = east_integer(2), *i42 = east_integer(42),
              *i99 = east_integer(99);
    EastValue *leaf_kids = east_array_new(odd);
    EastValue *leaf_fields[] = {i1, i2, normal, leaf_kids};
    EastValue *leaf = east_struct_new(odd_names, leaf_fields, 4, odd_struct);
    EastValue *kids = east_array_new(odd);
    east_array_push(kids, leaf);
    EastValue *top_fields[] = {i42, i99, normal, kids};
    EastValue *top = east_struct_new(odd_names, top_fields, 4, odd_struct);
    expect_encoded(top, odd,
                   "{\"field/with/slashes\":\"42\",\"field~with~tildes\":\"99\",\"normal\":"
                   "[\"1\",\"2\",\"3\"],\"children\":[{\"field/with/slashes\":\"1\","
                   "\"field~with~tildes\":\"2\",\"normal\":{\"$ref\":\"3#normal\"},"
                   "\"children\":[]}]}",
                   "a shared array under a plain name");
    EastValue *pair_fields[] = {normal, normal};
    const char *slash_names[] = {"a/b", "c~d"};
    EastType *slash_types[] = {ints, ints};
    EastType *slashes = east_struct_type(slash_names, slash_types, 2);
    EastValue *pair = east_struct_new(slash_names, pair_fields, 2, slashes);
    expect_encoded(pair, slashes, "{\"a/b\":[\"1\",\"2\",\"3\"],\"c~d\":{\"$ref\":\"1#a~1b\"}}",
                   "a name with a slash, escaped");
    release_if(pair);
    release_if(top);
    release_if(kids);
    release_if(leaf);
    release_if(leaf_kids);
    release_if(normal);
    release_if(i1);
    release_if(i2);
    release_if(i42);
    release_if(i99);

    /* A struct held twice holds its array twice: written once, then referred
     * to — the struct itself never is, as in TypeScript. The array is held by
     * the struct alone, so only the struct says it is reached twice. */
    const int64_t two[] = {1, 2};
    const char *xs_name[] = {"xs"};
    EastType *xs_type[] = {ints};
    EastType *holder = east_struct_type(xs_name, xs_type, 1);
    EastValue *xs = int_array(two, 2);
    EastValue *xs_fields[] = {xs};
    EastValue *held = east_struct_new(xs_name, xs_fields, 1, holder);
    east_value_release(xs);
    EastType *holders = east_array_type(holder);
    EastValue *twice = east_array_new(holder);
    east_array_push(twice, held);
    east_array_push(twice, held);
    east_value_release(held);
    expect_encoded(twice, holders, "[{\"xs\":[\"1\",\"2\"]},{\"xs\":{\"$ref\":\"2#0/xs\"}}]",
                   "a struct held twice");
    release_if(twice);

    /* So is a variant: its value is a step named by its case, and a flat
     * Option's value stands where the Option does. */
    const char *ab_cases[] = {"a", "b"};
    EastType *ab_types[] = {ints, &east_integer_type};
    EastType *ab = east_variant_type(ab_cases, ab_types, 2);
    const char *opt_cases[] = {"none", "some"};
    EastType *opt_types[] = {&east_null_type, ints};
    EastType *opt = east_variant_type(opt_cases, opt_types, 2);
    struct {
        EastType *type;
        const char *want;
    } variants[] = {
        {ab, "[{\"type\":\"a\",\"value\":[\"1\",\"2\"]},{\"type\":\"a\",\"value\":{\"$ref\":\"2#0/"
             "a\"}}]"},
        {opt, "[[\"1\",\"2\"],{\"$ref\":\"1#0\"}]"},
    };
    for (size_t k = 0; k < 2; k++) {
        EastType *type = variants[k].type;
        EastValue *payload = int_array(two, 2);
        EastValue *v = east_variant_new(type == ab ? "a" : "some", payload, type);
        east_value_release(payload);
        EastValue *list = east_array_new(type);
        east_array_push(list, v);
        east_array_push(list, v);
        release_if(v);
        EastType *list_type = east_array_type(type);
        expect_encoded(list, list_type, variants[k].want, "a variant held twice");
        EastValue *read = east_json_decode(variants[k].want, list_type);
        CHECK(read && east_value_equal(read, list) && read->data.array.len == 2 &&
                  read->data.array.items[0]->data.variant.value ==
                      read->data.array.items[1]->data.variant.value,
              "reads back with its array shared");
        release_if(read);
        release_if(list);
    }

    /* An array that holds itself is written once, its place referred to:
     * it was once walked until the stack ran out. */
    EastType *loop = east_recursive_type_new();
    east_recursive_type_set(loop, east_array_type(loop));
    EastValue *self = east_array_new(loop);
    east_array_push(self, self);
    expect_encoded(self, loop, "[{\"$ref\":\"1#\"}]", "an array that holds itself");
    EastValue *again = east_json_decode("[{\"$ref\":\"1#\"}]", loop);
    CHECK(again && again->kind == EAST_VAL_ARRAY && again->data.array.len == 1 &&
              again->data.array.items[0] == again,
          "and reads back holding itself");
    /* Each held twice — by the caller and by itself: dropped both ways. */
    if (again) {
        again->data.array.len = 0;
        east_value_release(again);
        east_value_release(again);
    }
    self->data.array.len = 0;
    east_value_release(self);
    east_value_release(self);
}

/* `depth` arrays, each holding the next, of the type Array of itself. */
static EastValue *nested(EastType *type, size_t depth)
{
    EastValue *inner = east_array_new(type);
    for (size_t i = 1; inner && i < depth; i++) {
        EastValue *outer = east_array_new(type);
        if (!outer) break;
        east_array_push(outer, inner);
        east_value_release(inner);
        inner = outer;
    }
    return inner;
}

static void test_encoder_depth(void)
{
    /* Each nesting is two levels — the wrapper and the array — as the
     * decoders count them: 1,000 fit in 2,048, 1,100 do not. */
    EastType *loop = east_recursive_type_new();
    east_recursive_type_set(loop, east_array_type(loop));
    EastValue *fits = nested(loop, 1000);
    char *json = fits ? east_json_encode(fits, loop) : NULL;
    CHECK(json != NULL, "1,000 nested arrays are written");
    EastValue *back = json ? east_json_decode(json, loop) : NULL;
    CHECK(back && east_value_equal(back, fits), "and read back");
    release_if(back);
    free(json);
    release_if(fits);
    EastValue *deep = nested(loop, 1100);
    json = deep ? east_json_encode(deep, loop) : NULL;
    CHECK(deep && json == NULL, "1,100 are refused, as no decoder would read them");
    free(json);
    release_if(deep);
}

/* ------------------------------------------------------------------ */
/*  A wrapper chain that closes on itself                              */
/* ------------------------------------------------------------------ */

/* Reads `doc` whole with the strict reader as `type`, expecting a refusal
 * saying `message`. */
static void expect_reader_refuses(const char *doc, EastType *type, const char *message,
                                  const char *what)
{
    char *error = NULL;
    EastJsonReader *r = east_json_reader_open(doc, strlen(doc), "", false, &error);
    CHECK(r != NULL, "the reader opens %s (%s)", doc, error ? error : "");
    free(error);
    error = NULL;
    EastValue *v = r ? east_json_reader_read(r, type, &error) : NULL;
    CHECK(v == NULL && error && strcmp(error, message) == 0, "%s is refused (%s)", what,
          error ? error : "no message");
    release_if(v);
    free(error);
    east_json_reader_free(r);
}

static void test_self_wrapper(void)
{
    /* A wrapper whose node is itself, and two wrappers each the other's
     * node — as a decoded type value can spell them — stand for no type. The
     * strict reader, which gives a wrapper no depth of its own, once followed
     * them until the stack ran out. */
    EastType *self = east_recursive_type_new();
    east_recursive_type_set(self, self);
    EastType *a = east_recursive_type_new();
    EastType *b = east_recursive_type_new();
    east_recursive_type_set(a, b);
    east_recursive_type_set(b, a);
    expect_reader_refuses("[1]", self, "the value's type is unknown", "a wrapper of itself");
    expect_reader_refuses("[1]", a, "the value's type is unknown", "two wrappers of each other");
    /* An Option of one: its flat payload's walk ends on a wrapper. */
    const char *cases[] = {"none", "some"};
    EastType *case_types[] = {&east_null_type, self};
    EastType *opt = east_variant_type(cases, case_types, 2);
    expect_reader_refuses("[1]", opt, "the value's type is unknown", "an Option of one");
    /* A Struct holding one, refused where it stands. */
    const char *f_name[] = {"f"};
    EastType *f_type[] = {self};
    expect_reader_refuses("{\"f\":1}", east_struct_type(f_name, f_type, 1),
                          "/f: the value's type is unknown", "a field of one");

    /* The whole-document decoders count each wrapper a level, so they stop
     * at the bound; and the encoder too. */
    expect_refused("[1]", self, "maximum nesting depth exceeded, got [1]", "");
    EastValue *one = east_integer(1);
    expect_encoded(one, self, NULL, "a value as a wrapper of itself");
    east_value_release(one);
}

int main(void)
{
    test_found_inputs();
    test_grammar();
    test_long_messages();
    test_matrices();
    test_references();
    test_one_acceptance();
    test_strings();
    test_raw_bytes();
    test_encoder_kinds();
    test_encoder_references();
    test_encoder_depth();
    test_self_wrapper();
    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("JSON codec gate: all checks passed\n");
    return 0;
}
