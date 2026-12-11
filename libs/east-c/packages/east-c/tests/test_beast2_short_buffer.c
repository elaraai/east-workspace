/*
 * Beast2 encoders and a buffer that cannot grow.
 *
 * A byte buffer whose grow fails takes no more bytes and stays failed
 * (byte_buffer_failed). Every beast2 encode looks at its buffers once, at its
 * finish, and fails — NULL, false or SIZE_MAX, with "out of memory" posted —
 * rather than hand back an encoding with bytes missing from it.
 *
 * The buffers are made to fail without allocating anything: a Blob whose
 * length is set past what a size holds, which a write cannot add to a
 * buffer's length. Its length is set back before it is released.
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

#define BLOB_BYTES 4

/* A Blob of four bytes that says it holds almost SIZE_MAX of them. */
static EastValue *blob_past_a_size(void)
{
    const uint8_t bytes[BLOB_BYTES] = {1, 2, 3, 4};
    EastValue *v = east_blob(bytes, BLOB_BYTES);
    if (v) v->data.blob.len = SIZE_MAX - BLOB_BYTES;
    return v;
}

static void blob_release(EastValue *v)
{
    if (!v) return;
    v->data.blob.len = BLOB_BYTES;
    east_value_release(v);
}

/* Whether the message posted says memory ran out; it is consumed. */
static bool posted_out_of_memory(void)
{
    char *err = east_builtin_get_error();
    bool oom = err && strstr(err, "out of memory") != NULL;
    free(err);
    return oom;
}

static EastValue *array_of(EastValue *element, EastType *elem_type)
{
    EastValue *arr = east_array_new(elem_type);
    east_array_push(arr, element);
    return arr;
}

/* The whole-value encoders: headerless, v4 (its value stream and its value
 * table's entries), and v5 (whole and indexed). */
static void test_whole_value(void)
{
    EastValue *blob = blob_past_a_size();
    EastType *blobs = east_array_type(&east_blob_type);
    EastValue *arr = array_of(blob, &east_blob_type);

    ByteBuffer *b = east_beast2_encode(blob, &east_blob_type);
    CHECK(b == NULL, "a headerless encode whose buffer failed fails");
    CHECK(posted_out_of_memory(), "and says memory ran out");
    if (b) byte_buffer_free(b);

    b = east_beast2_encode_v4(blob, &east_blob_type);
    CHECK(b == NULL, "a v4 encode whose value stream failed fails");
    CHECK(posted_out_of_memory(), "and says memory ran out");
    if (b) byte_buffer_free(b);

    b = east_beast2_encode_v4(arr, blobs);
    CHECK(b == NULL, "a v4 encode whose value table entry failed fails");
    CHECK(posted_out_of_memory(), "and says memory ran out");
    if (b) byte_buffer_free(b);

    b = east_beast2_encode_full(blob, &east_blob_type);
    CHECK(b == NULL, "a v5 encode whose value failed fails");
    CHECK(posted_out_of_memory(), "and says memory ran out");
    if (b) byte_buffer_free(b);

    b = east_beast2_encode_v5(arr, blobs, EAST_BEAST2_CODEC_NONE, true);
    CHECK(b == NULL, "an indexed v5 encode whose element failed fails");
    CHECK(posted_out_of_memory(), "and says memory ran out");
    if (b) byte_buffer_free(b);

    east_value_release(arr);
    blob_release(blob);
}

/* A fence, and where a collection's segments begin. */
static void test_fence_and_cut(void)
{
    EastValue *blob = blob_past_a_size();
    EastType *blobs = east_array_type(&east_blob_type);
    EastValue *arr = array_of(blob, &east_blob_type);

    ByteBuffer *fence = east_beast2_encode_fence(blob, &east_blob_type);
    CHECK(fence == NULL, "a fence whose buffer failed is refused");
    CHECK(posted_out_of_memory(), "and says memory ran out");
    if (fence) byte_buffer_free(fence);

    size_t starts[4];
    size_t found = east_beast2_segment_starts(arr, blobs, starts, 4);
    CHECK(found == SIZE_MAX, "cutting a collection whose element could not be weighed fails");
    CHECK(posted_out_of_memory(), "and says memory ran out");

    east_value_release(arr);
    blob_release(blob);
}

/* What a run sink was handed. */
typedef struct {
    size_t opened;
    size_t bytes;
    size_t closed;
} Sink;

static bool sink_open(void *ctx, size_t run)
{
    (void)run;
    ((Sink *)ctx)->opened++;
    return true;
}

static bool sink_write(void *ctx, const uint8_t *bytes, size_t len)
{
    (void)bytes;
    ((Sink *)ctx)->bytes += len;
    return true;
}

static bool sink_close(void *ctx)
{
    ((Sink *)ctx)->closed++;
    return true;
}

/* A sorter whose arena failed writes no run. */
static void test_run_sorter(void)
{
    EastValue *blob = blob_past_a_size();
    EastType *set = east_set_type(&east_blob_type);
    Sink seen = {0};
    Beast2RunSink sink = {&seen, sink_open, sink_write, sink_close};
    Beast2RunSorter *s =
        east_beast2_run_sorter_new(set, EAST_BEAST2_CODEC_NONE, &sink, NULL, false);
    CHECK(s != NULL, "a sorter is made");
    if (s) {
        east_beast2_run_sorter_add(s, blob);
        CHECK(!east_beast2_run_sorter_finish(s), "a sorter whose element could not be held fails");
        CHECK(posted_out_of_memory(), "and says memory ran out");
        CHECK(seen.opened == 0 && seen.bytes == 0 && seen.closed == 0, "and hands the sink no run");
        east_beast2_run_sorter_free(s);
    }
    blob_release(blob);
}

/* A value that fits encodes as before. */
static void test_fits(void)
{
    const uint8_t bytes[BLOB_BYTES] = {1, 2, 3, 4};
    EastValue *blob = east_blob(bytes, BLOB_BYTES);
    ByteBuffer *b = east_beast2_encode_full(blob, &east_blob_type);
    CHECK(b != NULL, "a Blob that fits encodes");
    if (b) {
        EastValue *back = east_beast2_decode_full(b->data, b->len, &east_blob_type);
        CHECK(back && east_value_equal(back, blob), "and decodes back");
        if (back) east_value_release(back);
        byte_buffer_free(b);
    }
    east_value_release(blob);
}

int main(void)
{
    test_whole_value();
    test_fence_and_cut();
    test_run_sorter();
    test_fits();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("beast2 short buffer gate: all checks passed\n");
    return 0;
}
