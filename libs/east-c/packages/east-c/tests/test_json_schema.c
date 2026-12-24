/*
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under the Business Source License 1.1. See LICENSE.md for details.
 */

/*
 * Cross-language JSON Schema emission gate for east_json_schema_for.
 *
 * Pins the exact 28-type x 3-draft (84 documents) corpus SHA-256 digest shared
 * with TypeScript (`libs/east/test/json_schema.spec.ts`) and Python
 * (`libs/east-py/packages/east-py/tests/serialization/test_json_schema.py`),
 * plus refusals for types with no JSON form and invalid draft identifiers.
 */

#include "east/json.h"
#include "east/sha256.h"
#include "east/types.h"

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

static EastType *option_of(EastType *inner)
{
    const char *names[2] = {"none", "some"};
    EastType *types[2] = {&east_null_type, inner};
    return east_variant_type(names, types, 2);
}

static EastType *make_recursive_list(void)
{
    EastType *self = east_recursive_type_new();
    const char *cons_names[2] = {"head", "tail"};
    EastType *cons_types[2] = {&east_integer_type, self};
    EastType *cons = east_struct_type(cons_names, cons_types, 2);
    const char *var_names[2] = {"nil", "cons"};
    EastType *var_types[2] = {&east_null_type, cons};
    EastType *inner = east_variant_type(var_names, var_types, 2);
    east_recursive_type_set(self, inner);
    return east_recursive_type_intern(self);
}

static EastType *make_chain(void)
{
    EastType *self = east_recursive_type_new();
    const char *names[2] = {"head", "next"};
    EastType *types[2] = {&east_integer_type, option_of(self)};
    EastType *inner = east_struct_type(names, types, 2);
    east_recursive_type_set(self, inner);
    return east_recursive_type_intern(self);
}

/* Whether nothing but white space follows the value read at `pointer`: `want`
 * the whole message when something does, and `at` its pointer. */
static void expect_end(const char *doc, const char *pointer, EastType *type, const char *want,
                       const char *at)
{
    char *err = NULL;
    EastJsonReader *r = east_json_reader_open(doc, strlen(doc), pointer, false, &err);
    CHECK(r != NULL, "%s: not opened: %s", doc, err ? err : "(null)");
    if (!r) {
        free(err);
        return;
    }
    EastValue *v = east_json_reader_read(r, type, &err);
    CHECK(v != NULL, "%s: not read: %s", doc, err ? err : "(null)");
    east_value_release(v);
    free(err);
    bool ended = east_json_reader_expect_end(r, &err);
    CHECK(ended == (want == NULL), "%s: %s", doc, ended ? "ended" : err ? err : "(null)");
    if (want) CHECK(err && strcmp(err, want) == 0, "%s: %s", doc, err ? err : "(null)");
    CHECK(strcmp(east_json_reader_error_pointer(r), at) == 0, "%s: at '%s'", doc,
          east_json_reader_error_pointer(r));
    free(err);
    /* A refusal is said again, not once, and with no message wanted too. */
    CHECK(east_json_reader_expect_end(r, NULL) == ended, "%s: another answer", doc);
    east_json_reader_free(r);
}

static void check_expect_end(void)
{
    expect_end("\"1\"", "", &east_integer_type, NULL, "");
    expect_end(" \"1\" \n\t\r ", "", &east_integer_type, NULL, "");
    expect_end("\"1\" 2", "", &east_integer_type,
               "expected end of document, got a number at byte 4", "");
    expect_end("\"1\"\n\xE2\x82\xAC", "", &east_integer_type,
               "expected end of document, got \"\xE2\x82\xAC\" at byte 4", "");
    expect_end("{\"a\":\"1\"}", "/a", &east_integer_type,
               "/a: expected end of document, got \"}\" at byte 8", "/a");
    CHECK(!east_json_reader_expect_end(NULL, NULL), "no reader has no end");
}

int main(void)
{
    EastType *recursive_type = make_recursive_list();
    EastType *chain_type = make_chain();

    const char *struct_names[3] = {"a", "b", "c"};
    EastType *struct_types[3] = {&east_string_type, &east_integer_type, &east_datetime_type};
    EastType *struct_t = east_struct_type(struct_names, struct_types, 3);

    const char *var_names[2] = {"ok", "err"};
    EastType *var_types[2] = {&east_integer_type, &east_string_type};
    EastType *var_t = east_variant_type(var_names, var_types, 2);

    const char *opt_var_names[2] = {"ok", "err"};
    EastType *opt_var_types[2] = {&east_null_type, &east_string_type};
    EastType *opt_var_t = east_variant_type(opt_var_names, opt_var_types, 2);

    const char *nested_names[4] = {"id", "tags", "note", "when"};
    EastType *nested_types[4] = {
        &east_integer_type,
        east_set_type(&east_string_type),
        option_of(&east_string_type),
        &east_datetime_type,
    };
    EastType *nested_t = east_array_type(east_struct_type(nested_names, nested_types, 4));

    const char *int_named_names[3] = {"b", "10", "2"};
    EastType *int_named_types[3] = {&east_integer_type, &east_string_type, &east_float_type};
    EastType *int_named_t = east_struct_type(int_named_names, int_named_types, 3);

    struct {
        const char *name;
        EastType *type;
    } corpus[] = {
        {"Null", &east_null_type},
        {"Boolean", &east_boolean_type},
        {"Integer", &east_integer_type},
        {"Float", &east_float_type},
        {"String", &east_string_type},
        {"DateTime", &east_datetime_type},
        {"Blob", &east_blob_type},
        {"Array", east_array_type(&east_integer_type)},
        {"Set", east_set_type(&east_string_type)},
        {"Dict", east_dict_type(&east_string_type, &east_integer_type)},
        {"Struct", struct_t},
        {"Variant", var_t},
        {"Option", option_of(&east_string_type)},
        {"Ref", east_ref_type(&east_integer_type)},
        {"Vector", east_vector_type(&east_float_type)},
        {"Matrix", east_matrix_type(&east_integer_type)},
        {"nested", nested_t},
        {"recursive", recursive_type},
        {"arrayRecursive", east_array_type(recursive_type)},
        {"optionInteger", option_of(&east_integer_type)},
        {"optionNull", option_of(&east_null_type)},
        {"optionOption", option_of(option_of(&east_string_type))},
        {"optionVariant", option_of(opt_var_t)},
        {"arrayOption", east_array_type(option_of(&east_string_type))},
        {"dictOption", east_dict_type(&east_string_type, option_of(&east_integer_type))},
        {"optionRecursive", option_of(recursive_type)},
        {"chain", chain_type},
        {"integerNamed", int_named_t},
    };

    const char *drafts[3] = {"2020-12", "draft-07", "openapi-3.0"};
    size_t n_corpus = sizeof(corpus) / sizeof(corpus[0]);

    EastSha256 sha;
    east_sha256_init(&sha);
    size_t line_count = 0;
    for (size_t d = 0; d < 3; d++) {
        for (size_t i = 0; i < n_corpus; i++) {
            char *err = NULL;
            char *doc = east_json_schema_for(corpus[i].type, drafts[d], &err);
            CHECK(doc != NULL, "draft=%s name=%s failed: %s", drafts[d], corpus[i].name,
                  err ? err : "(null)");
            free(err);
            if (!doc) continue;

            if (line_count > 0) {
                const uint8_t nl = '\n';
                east_sha256_update(&sha, &nl, 1);
            }
            east_sha256_update(&sha, (const uint8_t *)drafts[d], strlen(drafts[d]));
            const uint8_t pipe = '|';
            east_sha256_update(&sha, &pipe, 1);
            east_sha256_update(&sha, (const uint8_t *)corpus[i].name, strlen(corpus[i].name));
            const uint8_t eq = '=';
            east_sha256_update(&sha, &eq, 1);
            east_sha256_update(&sha, (const uint8_t *)doc, strlen(doc));
            free(doc);
            line_count++;
        }
    }

    uint8_t digest[EAST_SHA256_DIGEST_SIZE];
    east_sha256_final(&sha, digest);
    char hex[EAST_SHA256_HEX_SIZE];
    static const char HEX[] = "0123456789abcdef";
    for (size_t i = 0; i < EAST_SHA256_DIGEST_SIZE; i++) {
        hex[i * 2] = HEX[digest[i] >> 4];
        hex[i * 2 + 1] = HEX[digest[i] & 0x0f];
    }
    hex[EAST_SHA256_DIGEST_SIZE * 2] = '\0';

    const char *expected = "0f966637f10e01fc874c3f7df2c16244177e19ff295f0ebde5cd28c15650bb77";
    CHECK(line_count == 84, "expected 84 corpus lines, got %zu", line_count);
    CHECK(strcmp(hex, expected) == 0,
          "cross-language SHA-256 digest mismatch:\n  expected: %s\n  got:      %s", expected, hex);

    /* Refusals: Never, Function, AsyncFunction, and invalid draft */
    char *err = NULL;
    char *doc = east_json_schema_for(&east_never_type, "2020-12", &err);
    CHECK(doc == NULL && err != NULL && strstr(err, "cannot describe Never") != NULL,
          "Never refusal mismatch: %s", err ? err : "(null)");
    free(doc);
    free(err);

    EastType *fn_t = east_function_type(NULL, 0, &east_integer_type);
    doc = east_json_schema_for(fn_t, "2020-12", &err);
    CHECK(doc == NULL && err != NULL && strstr(err, "cannot describe Function") != NULL,
          "Function refusal mismatch: %s", err ? err : "(null)");
    free(doc);
    free(err);

    EastType *afn_t = east_async_function_type(NULL, 0, &east_integer_type);
    doc = east_json_schema_for(afn_t, "2020-12", &err);
    CHECK(doc == NULL && err != NULL && strstr(err, "cannot describe AsyncFunction") != NULL,
          "AsyncFunction refusal mismatch: %s", err ? err : "(null)");
    free(doc);
    free(err);

    doc = east_json_schema_for(&east_string_type, "draft-04", &err);
    CHECK(doc == NULL && err != NULL && strstr(err, "unsupported draft") != NULL,
          "invalid draft refusal mismatch: %s", err ? err : "(null)");
    free(doc);
    free(err);

    /* Empty draft defaults to 2020-12 */
    doc = east_json_schema_for(&east_string_type, "", &err);
    CHECK(doc != NULL && strstr(doc, "2020-12/schema") != NULL, "empty draft default mismatch: %s",
          doc ? doc : "(null)");
    free(doc);
    free(err);

    /* Cached integer pattern matches emitted Integer schema */
    const char *ipat = east_json_integer_pattern();
    CHECK(ipat != NULL && strncmp(ipat, "^(?:0|", 6) == 0 &&
              strstr(ipat, "9223372036854775807") != NULL,
          "east_json_integer_pattern invalid: %s", ipat ? ipat : "(null)");

    /* Structured error pointers via east_json_reader_error_pointer & _open_ex */
    const char *bad_nested = "{\"a\":{\"b\":\"nope\"}}";
    EastType *inner_s =
        east_struct_type((const char *[]){"b"}, (EastType *[]){&east_integer_type}, 1);
    EastType *outer_s = east_struct_type((const char *[]){"a"}, (EastType *[]){inner_s}, 1);
    char *open_ptr = NULL;
    EastJsonReader *r =
        east_json_reader_open_ex(bad_nested, strlen(bad_nested), "", false, &open_ptr, &err);
    CHECK(r != NULL && open_ptr == NULL && err == NULL, "reader open_ex failed unexpectedly");
    if (r) {
        EastValue *v = east_json_reader_read(r, outer_s, &err);
        CHECK(v == NULL && strcmp(east_json_reader_error_pointer(r), "/a/b") == 0,
              "expected error pointer /a/b, got '%s'", east_json_reader_error_pointer(r));
        free(err);
        err = NULL;
        east_json_reader_free(r);
    }
    free(open_ptr);
    open_ptr = NULL;
    const char *scalar_open = "{\"a\":\"str\"}";
    r = east_json_reader_open_ex(scalar_open, strlen(scalar_open), "/a/b", true, &open_ptr, &err);
    CHECK(r == NULL && open_ptr != NULL && strcmp(open_ptr, "/a") == 0,
          "expected open_ex pointer /a, got '%s'", open_ptr ? open_ptr : "(null)");
    free(open_ptr);
    free(err);
    err = NULL;

    check_expect_end();

    east_type_registry_clear();
    if (failures > 0) {
        fprintf(stderr, "test_json_schema: %d failure(s)\n", failures);
        return 1;
    }
    printf("test_json_schema: PASS (84/84 cross-language digest %s)\n", hex);
    return 0;
}
