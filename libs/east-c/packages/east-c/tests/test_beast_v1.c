/*
 * Beast v1 and byte buffer gate.
 *
 * What a beast v1 blob holds is untrusted, and what it decodes to is held to
 * the format as TypeScript reads it (beast.ts):
 *
 *   - a type schema is recursed into once per level, and refused past
 *     BEAST2_MAX_DEPTH levels, or where the thread's stack is spent, rather
 *     than run off the C stack — on a 256 KiB stack as on the main thread;
 *   - a field or case list ends in 0x00, a continuation byte is 0x01 or the
 *     0x00 that ends its collection, and the value is the whole of the data;
 *   - a blob's length is held to what is left, never added to an offset;
 *   - the encoder reads a container as the kind its type names, a paged one
 *     read whole, a variant through its case's name in the type it is written
 *     as, and refuses a type beast v1 has no form for.
 *
 * The byte buffer refuses a write it cannot take, and stays failed; and the
 * varint readers refuse a varint past its tenth byte, as TypeScript's do.
 */
#include <east/compat.h>
#include <east/east.h>

#include "../src/serialization/binary_utils.h"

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

static const uint8_t MAGIC[8] = {0x45, 0x61, 0x73, 0x74, 0x00, 0xEA, 0x57, 0xFF};

/* The beast v1 encoding of `v` as `t`, copied out; *len its length */
static uint8_t *encoded(EastValue *v, EastType *t, size_t *len)
{
    ByteBuffer *b = east_beast_encode(v, t);
    if (!b) return NULL;
    uint8_t *copy = malloc(b->len + 1);
    if (copy) memcpy(copy, b->data, b->len);
    *len = b->len;
    byte_buffer_free(b);
    return copy;
}

static EastValue *ints_of(int64_t a, int64_t b)
{
    EastValue *arr = east_array_new(&east_integer_type);
    EastValue *x = east_integer(a);
    EastValue *y = east_integer(b);
    east_array_push(arr, x);
    east_array_push(arr, y);
    east_value_release(x);
    east_value_release(y);
    return arr;
}

/* A decode, held to saying why when it refuses — and only then */
static EastValue *decoded(const uint8_t *data, size_t len, EastType *type)
{
    free(east_builtin_get_error());
    EastValue *got = east_beast_decode(data, len, type);
    char *why = east_builtin_get_error();
    CHECK((got == NULL) == (why != NULL && why[0] != '\0'), "a decode %s",
          got ? "says a reason for a value it gave" : "is refused with no reason");
    free(why);
    return got;
}

/* A decode, run where its stack is chosen */
typedef struct {
    const uint8_t *data;
    size_t len;
    EastType *type;
    EastValue *got;
} Decode;

static void *run_decode(void *arg)
{
    Decode *d = arg;
    d->got = decoded(d->data, d->len, d->type);
    return NULL;
}

/* The decode on a thread of a 256 KiB stack, which BEAST2_MAX_DEPTH levels of
 * schema overrun — on Windows on the main thread, as test_stack_guard.c runs
 * there, whose reserve the guard's budget caps */
static void run_decode_on_small_stack(Decode *d)
{
#ifdef _WIN32
    run_decode(d);
#else
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, (size_t)256 * 1024);
    pthread_t t;
    if (pthread_create(&t, &attr, run_decode, d) != 0)
        CHECK(0, "cannot start a thread with a 256 KiB stack");
    else
        pthread_join(t, NULL);
    pthread_attr_destroy(&attr);
#endif
}

/* A schema nesting a million Arrays: refused, where it once recursed once
 * per byte — and on a small stack, where the stack is spent */
static void test_type_depth(void)
{
    size_t n = 1000000;
    uint8_t *data = calloc(8 + n + 8, 1);
    if (!data) return;
    memcpy(data, MAGIC, 8);
    EastType *ints = east_array_type(&east_integer_type);
    EastValue *v = decoded(data, 8 + n + 8, ints);
    CHECK(v == NULL, "a schema a million levels deep is refused");
    if (v) east_value_release(v);

    Decode d = {data, 8 + n + 8, ints, NULL};
    run_decode_on_small_stack(&d);
    CHECK(d.got == NULL, "a schema a million levels deep is refused on a 256 KiB stack");
    if (d.got) east_value_release(d.got);
    free(data);
}

/* The format held as TypeScript reads it */
static void test_format(void)
{
    EastType *ints = east_array_type(&east_integer_type);
    EastValue *arr = ints_of(1, 2);
    size_t len = 0;
    uint8_t *bytes = encoded(arr, ints, &len);
    CHECK(bytes != NULL, "an array encodes");
    if (bytes) {
        EastValue *back = decoded(bytes, len, ints);
        CHECK(back && east_value_equal(back, arr), "and decodes back");
        if (back) east_value_release(back);

        /* A byte after the value */
        bytes[len] = 0x00;
        back = decoded(bytes, len + 1, ints);
        CHECK(back == NULL, "data after the value is refused");
        if (back) east_value_release(back);

        /* A continuation byte that is neither 0x01 nor 0x00 */
        bytes[len - 1] = 0x02;
        back = decoded(bytes, len, ints);
        CHECK(back == NULL, "a continuation byte of 0x02 is refused");
        if (back) east_value_release(back);

        /* No end to the collection */
        back = decoded(bytes, len - 1, ints);
        CHECK(back == NULL, "a collection the data ends in is refused");
        if (back) east_value_release(back);
        free(bytes);
    }
    east_value_release(arr);

    /* Nothing, too little for a header, and another format's */
    const uint8_t other[9] = {0x89, 0x45, 0x61, 0x73, 0x74, 0x0D, 0x0A, 0x05, 0x00};
    CHECK(!decoded(NULL, 0, ints) && !decoded(MAGIC, 7, ints) && !decoded(MAGIC, 8, ints) &&
              !decoded(other, sizeof other, ints),
          "no data, a cut header, no schema and another magic are refused");

    /* A String whose bytes are no UTF-8 reads as TextDecoder reads them */
    const uint8_t text[8 + 1 + 4] = {0x45, 0x61, 0x73, 0x74, 0x00, 0xEA, 0x57,
                                     0xFF, 10,   'a',  0xFF, 'b',  0x00};
    EastValue *said = decoded(text, sizeof text, &east_string_type);
    CHECK(said && strcmp(said->data.string.data, "a\xEF\xBF\xBD"
                                                 "b") == 0,
          "a byte that is no UTF-8 reads as U+FFFD");
    if (said) east_value_release(said);

    /* A struct's field list with no 0x00 after it: the value's first byte
     * once ended it */
    const char *a[1] = {"a"};
    EastType *one[1] = {&east_integer_type};
    EastType *st = east_struct_type(a, one, 1);
    uint8_t unended[8 + 5 + 8];
    memcpy(unended, MAGIC, 8);
    const uint8_t schema[5] = {11, 0x01, 'a', 0x00, 6};
    memcpy(unended + 8, schema, 5);
    memset(unended + 13, 0x80, 8);
    EastValue *s = decoded(unended, sizeof unended, st);
    CHECK(s == NULL, "a field list with no end is refused");
    if (s) east_value_release(s);
    east_type_release(st);

    /* A blob's length near the top of 64 bits: once added to the offset */
    uint8_t blob[8 + 1 + 8 + 4];
    memcpy(blob, MAGIC, 8);
    blob[8] = 1; /* Blob */
    const uint8_t huge[8] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xF8};
    memcpy(blob + 9, huge, 8);
    memset(blob + 17, 0xAB, 4);
    EastValue *b = decoded(blob, sizeof blob, &east_blob_type);
    CHECK(b == NULL, "a blob longer than the data is refused");
    if (b) east_value_release(b);
}

/* The encoder reads each value through the arm its type names */
static void test_encoder_reads(void)
{
    /* A variant made as a narrower type: its case by name in the wider one,
     * once by its own index there */
    const char *narrow_names[1] = {"b"};
    EastType *narrow_types[1] = {&east_integer_type};
    EastType *narrow = east_variant_type(narrow_names, narrow_types, 1);
    const char *wide_names[2] = {"a", "b"};
    EastType *wide_types[2] = {east_array_type(&east_integer_type), &east_integer_type};
    EastType *wide = east_variant_type(wide_names, wide_types, 2);
    EastValue *five = east_integer(5);
    EastValue *v = east_variant_new("b", five, narrow);
    size_t len = 0;
    uint8_t *bytes = encoded(v, wide, &len);
    CHECK(bytes != NULL, "a narrower variant encodes as the wider type");
    if (bytes) {
        EastValue *back = decoded(bytes, len, wide);
        CHECK(back && strcmp(east_variant_case_name(back), "b") == 0 &&
                  back->data.variant.value->data.integer == 5,
              "and decodes as its own case");
        if (back) east_value_release(back);
        free(bytes);
    }
    east_value_release(v);
    east_value_release(five);

    /* A paged array: read whole, once read as an array's fields */
    EastType *ints = east_array_type(&east_integer_type);
    EastValue *arr = ints_of(3, 4);
    ByteBuffer *paged_blob = east_beast2_encode_paged(arr, ints, EAST_BEAST2_CODEC_NONE);
    CHECK(paged_blob != NULL, "the array encodes paged");
    if (paged_blob) {
        uint8_t *data = paged_blob->data;
        size_t plen = paged_blob->len;
        paged_blob->data = NULL;
        byte_buffer_free(paged_blob);
        EastValue *paged = east_beast2_open_paged(data, plen, ints);
        if (!paged) free(data);
        size_t elen = 0, alen = 0;
        uint8_t *from_paged = paged ? encoded(paged, ints, &elen) : NULL;
        uint8_t *from_array = encoded(arr, ints, &alen);
        CHECK(from_paged && from_array && elen == alen && memcmp(from_paged, from_array, alen) == 0,
              "a paged array encodes as the array it pages");
        free(from_paged);
        free(from_array);
        if (paged) east_value_release(paged);
    }
    east_value_release(arr);

    /* A value not of the kind its type names */
    EastValue *str = east_string("not an array");
    ByteBuffer *wrong = east_beast_encode(str, ints);
    CHECK(wrong == NULL, "a String written as an Array is refused");
    if (wrong) byte_buffer_free(wrong);
    east_value_release(str);

    /* A type beast v1 has no form for, as TypeScript refuses it */
    EastType *vt = east_vector_type(&east_float_type);
    EastValue *vec = east_vector_new(&east_float_type, 1);
    ByteBuffer *none = east_beast_encode(vec, vt);
    CHECK(none == NULL, "a Vector is refused");
    if (none) byte_buffer_free(none);
    east_value_release(vec);
}

/* The byte buffer refuses a write it cannot take: a size the buffer's length
 * and it cannot be summed to once wrapped, and was copied in whole */
static void test_byte_buffer(void)
{
    ByteBuffer *b = byte_buffer_new(16);
    CHECK(b != NULL, "a buffer is made");
    if (!b) return;
    byte_buffer_write_u8(b, 7);
    uint8_t src[4] = {1, 2, 3, 4};
    byte_buffer_write_bytes(b, src, SIZE_MAX);
    CHECK(byte_buffer_failed(b), "a write past what a size holds fails the buffer");
    size_t len = b->len;
    byte_buffer_write_u8(b, 8);
    byte_buffer_write_bytes(b, src, sizeof src);
    write_varint(b, UINT64_MAX);
    CHECK(b->len == len && byte_buffer_failed(b), "a failed buffer takes nothing more");
    CHECK(b->data[0] == 7, "and keeps what it held");
    byte_buffer_free(b);

    ByteBuffer *ok = byte_buffer_new(1);
    for (int i = 0; i < 1000; i++)
        byte_buffer_write_bytes(ok, src, sizeof src);
    CHECK(!byte_buffer_failed(ok) && ok->len == 4000, "a buffer grows as it is written");
    byte_buffer_free(ok);
}

/* A varint's tenth byte holds its top bit and ends it */
static void test_varints(void)
{
    uint8_t bytes[11];
    memset(bytes, 0xFF, 9);
    uint64_t u = 0;
    int64_t s = 0;
    size_t off;

    bytes[9] = 0x01;
    off = 0;
    CHECK(read_varint_checked(bytes, 10, &off, &u) && u == UINT64_MAX && off == 10,
          "ten bytes of all ones read as the top of 64 bits");

    bytes[9] = 0x81;
    bytes[10] = 0x00;
    off = 0;
    CHECK(!read_varint_checked(bytes, 11, &off, &u), "a varint past its tenth byte is refused");
    off = 0;
    CHECK(!read_zigzag_checked(bytes, 11, &off, &s), "a zig-zag varint past it is refused");

    bytes[9] = 0x02;
    off = 0;
    CHECK(!read_varint_checked(bytes, 10, &off, &u), "a tenth byte past the top bit is refused");

    /* Zig-zag over the whole of 64 bits, on the unsigned type */
    const int64_t values[] = {0, -1, 1, INT64_MIN, INT64_MAX, INT64_MIN + 1};
    for (size_t i = 0; i < sizeof values / sizeof values[0]; i++) {
        ByteBuffer *b = byte_buffer_new(16);
        write_zigzag(b, values[i]);
        off = 0;
        CHECK(read_zigzag_checked(b->data, b->len, &off, &s) && s == values[i] && off == b->len,
              "%lld reads back zig-zag", (long long)values[i]);
        byte_buffer_free(b);
    }
}

int main(void)
{
    test_type_depth();
    test_format();
    test_encoder_reads();
    test_byte_buffer();
    test_varints();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("beast v1 gate: all checks passed\n");
    return 0;
}
