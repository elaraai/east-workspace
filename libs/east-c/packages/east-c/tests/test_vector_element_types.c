/*
 * Vector and Matrix element types read from data.
 *
 * TypeScript's VectorType and MatrixType take a Float, Integer or Boolean
 * element and refuse any other ("Vector element type must be Float, Integer,
 * or Boolean, got .String"). Every reader that builds a Vector or Matrix type
 * from data refuses the same, in those words: a beast2 v4 type table, a v5
 * type section, and a type value. (Beast v1's schema has no Vector or Matrix
 * at all; the East text and JSON readers hold their own.) The C constructors
 * themselves still take any element type.
 */
#include <east/east.h>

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

/* The type table tags of beast2 (internal.h). */
#define TAG_STRING 0x01
#define TAG_FLOAT 0x03
#define TAG_VECTOR 0x0E
#define TAG_MATRIX 0x0F

/* Whether the message posted is `expected`; it is consumed. */
static bool posted(const char *expected)
{
    char *err = east_builtin_get_error();
    bool same = err && strcmp(err, expected) == 0;
    if (!same) fprintf(stderr, "  posted: %s\n", err ? err : "(nothing)");
    free(err);
    return same;
}

/* The blob of `value` as `type`, its type table's Float entry — the one
 * followed by `tag` naming it — made a String: the table then names a
 * Vector<String> or Matrix<String>. */
static ByteBuffer *with_string_element(ByteBuffer *blob, uint8_t tag)
{
    for (size_t i = 8; blob && i + 2 < blob->len; i++) {
        if (blob->data[i] == TAG_FLOAT && blob->data[i + 1] == tag && blob->data[i + 2] == 0x00) {
            blob->data[i] = TAG_STRING;
            return blob;
        }
    }
    return NULL;
}

static void test_beast2(void)
{
    EastType *vec = east_vector_type(&east_float_type);
    EastValue *v = east_vector_new(&east_float_type, 2);
    EastType *mat = east_matrix_type(&east_float_type);
    EastValue *m = east_matrix_new(&east_float_type, 1, 1);

    /* v4: a type table at the head of the blob */
    ByteBuffer *b = with_string_element(east_beast2_encode_v4(v, vec), TAG_VECTOR);
    CHECK(b != NULL, "a v4 blob of a Vector<Float> holds its type table");
    if (b) {
        EastValue *back = east_beast2_decode_auto(b->data, b->len);
        CHECK(back == NULL, "a v4 type table naming a Vector<String> is refused");
        CHECK(posted("Vector element type must be Float, Integer, or Boolean, got .String"),
              "in TypeScript's words");
        if (back) east_value_release(back);
        EastType *t = east_beast2_extract_type(b->data, b->len);
        CHECK(t == NULL, "and names no type");
        free(east_builtin_get_error());
        byte_buffer_free(b);
    }

    /* v5: a type section in the header */
    b = with_string_element(east_beast2_encode_full(m, mat), TAG_MATRIX);
    CHECK(b != NULL, "a v5 blob of a Matrix<Float> holds its type section");
    if (b) {
        EastValue *back = east_beast2_decode_auto(b->data, b->len);
        CHECK(back == NULL, "a v5 type section naming a Matrix<String> is refused");
        CHECK(posted("Matrix element type must be Float, Integer, or Boolean, got .String"),
              "in TypeScript's words");
        if (back) east_value_release(back);
        byte_buffer_free(b);
    }

    /* The element types TypeScript takes still read. */
    b = east_beast2_encode_full(v, vec);
    EastValue *back = b ? east_beast2_decode_auto(b->data, b->len) : NULL;
    CHECK(back && east_value_equal(back, v), "a Vector<Float> reads back");
    if (back) east_value_release(back);
    if (b) byte_buffer_free(b);

    east_value_release(v);
    east_value_release(m);
}

static void test_type_value(void)
{
    east_type_of_type_init();
    /* The constructor takes the element; the type value it converts to is
     * the one data could spell. */
    EastType *strings = east_vector_type(&east_string_type);
    CHECK(strings != NULL, "the constructor still takes a String element");
    EastValue *tv = strings ? east_type_to_value(strings) : NULL;
    CHECK(tv != NULL, "and its type value is written");
    if (tv) {
        EastType *t = east_type_from_value(tv);
        CHECK(t == NULL, "a type value of a Vector<String> is refused");
        CHECK(posted("Vector element type must be Float, Integer, or Boolean, got .String"),
              "in TypeScript's words");
        east_value_release(tv);
    }

    EastType *nested = east_matrix_type(east_array_type(&east_boolean_type));
    tv = nested ? east_type_to_value(nested) : NULL;
    if (tv) {
        EastType *t = east_type_from_value(tv);
        CHECK(t == NULL, "a type value of a Matrix<Array<Boolean>> is refused");
        CHECK(posted("Matrix element type must be Float, Integer, or Boolean, got .Array "
                     ".Boolean"),
              "in TypeScript's words");
        east_value_release(tv);
    }

    const EastType *ok[3] = {&east_float_type, &east_integer_type, &east_boolean_type};
    for (int i = 0; i < 3; i++) {
        EastType *vt = east_vector_type((EastType *)ok[i]);
        EastValue *val = east_type_to_value(vt);
        EastType *t = val ? east_type_from_value(val) : NULL;
        CHECK(t == vt, "a type value of a Vector<%s> converts", east_type_kind_name(ok[i]->kind));
        if (val) east_value_release(val);
    }
}

int main(void)
{
    test_beast2();
    test_type_value();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("vector element types gate: all checks passed\n");
    return 0;
}
