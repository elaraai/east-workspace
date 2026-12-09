/*
 * A decode that runs out of memory fails; it never hands back less than the
 * value it read.
 *
 * Each value is encoded once, then decoded again and again with one
 * allocation refused — the first, then the second, and so on — until a
 * decode needs none refused. Every decode must return either nothing or the
 * whole value: an element its container could not take must fail the decode,
 * not leave the container short. Every decoder that fills an Array, a Set or a
 * Dict an element at a time is run: beast2 v4 and v5, beast v1, East text,
 * JSON and CSV.
 *
 * The allocations are refused through the linker's --wrap of malloc, calloc
 * and realloc (CMakeLists.txt), so this gate builds where the GNU linker
 * does. Run under ASan/LSan it also holds every failure path to what it
 * allocated.
 */
#include <east/east.h>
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

/* ----- refusing one allocation ------------------------------------------ */

void *__real_malloc(size_t size);
void *__real_calloc(size_t count, size_t size);
void *__real_realloc(void *ptr, size_t size);

/* The allocations still to go before the one refused; -1 when none is. */
static long countdown = -1;
/* Whether the allocation was refused since the countdown was set. */
static bool refused;

static bool refuse_this_one(void)
{
    if (countdown < 0) return false;
    if (countdown-- > 0) return false;
    refused = true;
    return true;
}

void *__wrap_malloc(size_t size)
{
    return refuse_this_one() ? NULL : __real_malloc(size);
}

void *__wrap_calloc(size_t count, size_t size)
{
    return refuse_this_one() ? NULL : __real_calloc(count, size);
}

void *__wrap_realloc(void *ptr, size_t size)
{
    return refuse_this_one() ? NULL : __real_realloc(ptr, size);
}

/* ----- the codecs --------------------------------------------------------- */

typedef struct {
    const char *name;
    void *bytes; /* the encoding, made with nothing refused */
    size_t len;
} Encoded;

typedef enum { BEAST2_V4, BEAST2_V5, BEAST_V1, EAST_TEXT, JSON, CSV, CODECS } Codec;

static const char *const CODEC_NAMES[CODECS] = {"beast2 v4", "beast2 v5", "beast v1",
                                                "East text", "JSON",      "CSV"};

static bool encode(Codec codec, EastValue *value, EastType *type, Encoded *out)
{
    out->name = CODEC_NAMES[codec];
    ByteBuffer *buf = NULL;
    char *text = NULL;
    switch (codec) {
    case BEAST2_V4:
        buf = east_beast2_encode_v4(value, type);
        break;
    case BEAST2_V5:
        buf = east_beast2_encode_full(value, type);
        break;
    case BEAST_V1:
        buf = east_beast_encode(value, type);
        break;
    case EAST_TEXT:
        text = east_print_value(value, type);
        break;
    case JSON:
        text = east_json_encode(value, type);
        break;
    case CSV:
        text = east_csv_encode(value, type, NULL);
        break;
    case CODECS:
        break;
    }
    if (buf) {
        out->len = buf->len;
        out->bytes = malloc(buf->len ? buf->len : 1);
        if (out->bytes) memcpy(out->bytes, buf->data, buf->len);
        byte_buffer_free(buf);
    } else if (text) {
        out->len = strlen(text);
        out->bytes = text;
    } else {
        out->bytes = NULL;
    }
    return out->bytes != NULL;
}

static EastValue *decode(Codec codec, const Encoded *in, EastType *type)
{
    switch (codec) {
    case BEAST2_V4:
    case BEAST2_V5:
        return east_beast2_decode_full(in->bytes, in->len, type);
    case BEAST_V1:
        return east_beast_decode(in->bytes, in->len, type);
    case EAST_TEXT:
        return east_parse_value(in->bytes, type);
    case JSON:
        return east_json_decode(in->bytes, type);
    case CSV:
        return east_csv_decode(in->bytes, type, NULL);
    case CODECS:
        break;
    }
    return NULL;
}

/* Decodes `value`'s encoding with each allocation refused in turn: every
 * decode returns nothing or the whole value, and the one that needs none
 * refused returns it. */
static void sweep(Codec codec, const char *what, EastValue *value, EastType *type)
{
    Encoded in;
    if (!encode(codec, value, type, &in)) {
        CHECK(false, "%s: %s could not be encoded", CODEC_NAMES[codec], what);
        free(east_builtin_get_error());
        return;
    }
    bool whole = false;
    for (long k = 0; !whole && k < 100000; k++) {
        refused = false;
        countdown = k;
        EastValue *got = decode(codec, &in, type);
        countdown = -1;
        if (got) {
            CHECK(east_value_equal(got, value),
                  "%s: %s decoded with allocation %ld refused to a value that is not the whole",
                  in.name, what, k + 1);
            east_value_release(got);
        } else {
            CHECK(refused, "%s: %s did not decode with no allocation refused", in.name, what);
        }
        free(east_builtin_get_error());
        /* Every decode here allocates: one that refused nothing at first
         * would say the allocators are not the ones refusing. */
        CHECK(k > 0 || refused, "%s: %s had no allocation to refuse", in.name, what);
        whole = !refused;
    }
    CHECK(whole, "%s: %s never decoded whole", in.name, what);
    free(in.bytes);
}

/* ----- the values --------------------------------------------------------- */

/* Past EAST_SMALL_COLLECTION_MAX, so a Set or a Dict moves into a tree as it
 * is filled and its inserts allocate. */
#define ELEMENTS (EAST_SMALL_COLLECTION_MAX + 44)

static EastValue *array_of_nulls(EastType *elem)
{
    EastValue *a = east_array_new(elem);
    for (int i = 0; i < ELEMENTS; i++)
        east_array_push(a, east_null());
    return a;
}

static EastValue *array_of_integers(EastType *elem)
{
    EastValue *a = east_array_new(elem);
    for (int i = 0; i < ELEMENTS; i++) {
        EastValue *v = east_integer(i * 7919 % 1000);
        east_array_push(a, v);
        east_value_release(v);
    }
    return a;
}

static EastValue *set_of_integers(EastType *elem)
{
    EastValue *s = east_set_new(elem);
    for (int i = 0; i < ELEMENTS; i++) {
        EastValue *v = east_integer(i * 31);
        east_set_insert(s, v);
        east_value_release(v);
    }
    return s;
}

static EastValue *dict_of_strings(EastType *key, EastType *value)
{
    EastValue *d = east_dict_new(key, value);
    for (int i = 0; i < ELEMENTS; i++) {
        char name[16];
        snprintf(name, sizeof name, "key%02d", i);
        EastValue *k = east_string(name), *v = east_integer(i);
        east_dict_set(d, k, v);
        east_value_release(k);
        east_value_release(v);
    }
    return d;
}

static EastValue *rows_of(EastType *row)
{
    EastValue *a = east_array_new(row);
    for (int i = 0; i < ELEMENTS; i++) {
        char text[16];
        snprintf(text, sizeof text, "row %d", i);
        EastValue *n = east_integer(i), *s = east_string(text);
        EastValue *values[2] = {n, s};
        const char *names[2] = {"n", "s"};
        EastValue *r = east_struct_new(names, values, 2, row);
        east_array_push(a, r);
        east_value_release(r);
        east_value_release(n);
        east_value_release(s);
    }
    return a;
}

int main(void)
{
    east_type_of_type_init();

    EastType *nulls = east_array_type(&east_null_type);
    EastType *ints = east_array_type(&east_integer_type);
    EastType *set = east_set_type(&east_integer_type);
    EastType *dict = east_dict_type(&east_string_type, &east_integer_type);
    const char *field_names[2] = {"n", "s"};
    EastType *field_types[2] = {&east_integer_type, &east_string_type};
    EastType *row = east_struct_type(field_names, field_types, 2);
    EastType *rows = east_array_type(row);

    struct {
        const char *what;
        EastType *type;
        EastValue *value;
    } cases[] = {
        {"an Array of Nulls", nulls, array_of_nulls(&east_null_type)},
        {"an Array of Integers", ints, array_of_integers(&east_integer_type)},
        {"a Set of Integers", set, set_of_integers(&east_integer_type)},
        {"a Dict of Strings to Integers", dict,
         dict_of_strings(&east_string_type, &east_integer_type)},
        {"an Array of rows", rows, rows_of(row)},
    };
    size_t n_cases = sizeof cases / sizeof cases[0];

    for (size_t i = 0; i < n_cases; i++) {
        for (Codec codec = 0; codec < CODECS; codec++) {
            /* CSV holds an Array of rows, and only that. */
            if (codec == CSV && cases[i].type != rows) continue;
            sweep(codec, cases[i].what, cases[i].value, cases[i].type);
        }
        east_value_release(cases[i].value);
    }

    east_type_release(rows);
    east_type_release(row);
    east_type_release(dict);
    east_type_release(set);
    east_type_release(ints);
    east_type_release(nulls);

    if (failures > 0) {
        fprintf(stderr, "%d check(s) failed\n", failures);
        return 1;
    }
    printf("decode out of memory: all checks passed\n");
    return 0;
}
