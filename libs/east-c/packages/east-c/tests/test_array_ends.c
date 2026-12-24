/*
 * Gate: an Array is as cheap at its front as at its end.
 *
 * Taking the first element out, or putting one before it, moved every other
 * element, so a queue drained from the front was quadratic: 200,000 elements
 * took 4.7 s. An array now keeps the slots its front gives up, and room it has
 * made there. Asserted here, on the representation, so it is the same on every
 * machine:
 *
 *   1. every operation at either end, in random order, against a reference
 *      model — what the array holds, in order, and one reference for each;
 *   2. an array drained from the front never moves an element;
 *   3. elements put at the front one at a time move the others only as often
 *      as a buffer grows;
 *   4. a queue as long as ever keeps a buffer as long as ever.
 */
#include <east/values.h>

#include <stdint.h>
#include <stdio.h>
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

/* A fixed-seed LCG: the same operations on every run and platform. */
static uint64_t rng_state = 0x9E3779B97F4A7C15ull;
static uint32_t rng(void)
{
    rng_state = rng_state * 6364136223846793005ull + 1442695040888963407ull;
    return (uint32_t)(rng_state >> 33);
}

static bool push_first(EastValue *arr, EastValue *val)
{
    if (!east_array_open_front(arr, 1)) return false;
    CHECK(arr->data.array.items[0] == NULL, "a slot opened is empty");
    east_value_retain(val);
    arr->data.array.items[0] = val;
    return true;
}

/* The slots of an array's buffer. */
static size_t slots(const EastValue *arr)
{
    return arr->data.array.head + arr->data.array.cap;
}

/* ---- 1 ------------------------------------------------------------------ */

enum { VALUES = 64, MODEL = 4000, OPS = 60000 };

static void test_against_a_model(void)
{
    static size_t model[MODEL]; /* which value is at each place */
    EastValue *values[VALUES];
    int held[VALUES] = {0};
    for (size_t i = 0; i < VALUES; i++)
        values[i] = east_integer((int64_t)i);

    EastValue *arr = east_array_new(&east_integer_type);
    size_t len = 0;
    for (size_t op = 0; op < OPS && failures == 0; op++) {
        /* It grows for a while, then shrinks, and again. */
        bool grow = rng() % 10 < ((op / 5000) % 2 == 0 ? 8u : 2u);
        bool front = rng() % 2 == 0;
        size_t which = rng() % VALUES;
        if (op % 9973 == 9972) {
            size_t need = len + rng() % 100;
            CHECK(east_array_reserve(arr, need) && arr->data.array.cap >= need, "room is had");
        } else if (grow && len < MODEL) {
            if (front) {
                CHECK(push_first(arr, values[which]), "pushed at the front");
                memmove(model + 1, model, len * sizeof model[0]);
                model[0] = which;
            } else {
                east_array_push(arr, values[which]);
                model[len] = which;
            }
            held[which]++;
            len++;
        } else if (len > 0) {
            size_t want = front ? model[0] : model[len - 1];
            EastValue *got;
            if (front) {
                got = east_array_pop_first(arr);
                memmove(model, model + 1, (len - 1) * sizeof model[0]);
            } else {
                got = arr->data.array.items[--arr->data.array.len];
            }
            CHECK(got == values[want], "op %zu takes out what the model does", op);
            east_value_release(got);
            held[want]--;
            len--;
        } else {
            CHECK(east_array_pop_first(arr) == NULL, "an empty array has no first element");
        }
        CHECK(east_array_len(arr) == len && len <= arr->data.array.cap, "op %zu: %zu long, not %zu",
              op, east_array_len(arr), len);
        if (op % 97 == 0)
            for (size_t i = 0; i < len; i++)
                CHECK(east_array_get(arr, i) == values[model[i]], "op %zu: element %zu", op, i);
    }
    for (size_t i = 0; i < VALUES; i++)
        CHECK(values[i]->ref_count == 1 + held[i], "value %zu is held %d times, not %d", i,
              values[i]->ref_count, 1 + held[i]);
    east_value_release(arr);
    for (size_t i = 0; i < VALUES; i++) {
        CHECK(values[i]->ref_count == 1, "value %zu is let go of", i);
        east_value_release(values[i]);
    }
}

/* ---- 2, 3 and 4 --------------------------------------------------------- */

static void test_what_moves(void)
{
    enum { N = 100000 };
    EastValue *one = east_integer(1);

    EastValue *arr = east_array_new(&east_integer_type);
    size_t moved = 0;
    for (int i = 0; i < N; i++) {
        EastValue **before = arr->data.array.items;
        size_t head = arr->data.array.head;
        CHECK(push_first(arr, one), "pushed at the front");
        moved += head == 0 || arr->data.array.items != before - 1;
    }
    CHECK(moved < 40, "%d pushed at the front move the others %zu times", N, moved);
    CHECK(slots(arr) < 3 * (size_t)N, "in a buffer of %zu", slots(arr));

    moved = 0;
    while (arr->data.array.len > 1) {
        EastValue **before = arr->data.array.items;
        east_value_release(east_array_pop_first(arr));
        moved += arr->data.array.items != before + 1;
    }
    CHECK(moved == 0, "taking the first out moves the others %zu times", moved);
    east_value_release(east_array_pop_first(arr));
    CHECK(arr->data.array.head == 0 && arr->data.array.len == 0, "an emptied array starts afresh");

    /* A queue of ten, for a long time. */
    EastValue *queue = east_array_new(&east_integer_type);
    for (int i = 0; i < 10; i++)
        east_array_push(queue, one);
    for (int i = 0; i < N; i++) {
        east_array_push(queue, one);
        east_value_release(east_array_pop_first(queue));
    }
    CHECK(east_array_len(queue) == 10 && slots(queue) <= 32, "a queue of ten keeps %zu slots",
          slots(queue));

    CHECK(one->ref_count == 11, "one reference for each (%d)", one->ref_count);
    east_value_release(arr);
    east_value_release(queue);
    CHECK(one->ref_count == 1, "and none after (%d)", one->ref_count);
    east_value_release(one);
}

int main(void)
{
    test_against_a_model();
    test_what_moves();
    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("array ends gate: all checks passed\n");
    return 0;
}
