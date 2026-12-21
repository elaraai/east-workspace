/*
 * Distance gate.
 *
 * east_value_distance_for is TypeScript's distanceFor (libs/east/src/
 * distance.ts), to the same float: the IR compliance suite holds the two
 * together through the `Distance` builtin, and this gate pins the function a
 * host calls, case by case as libs/east/src/distance.spec.ts does, each
 * expected float written as the sum the function takes.
 *
 *   - each measure of each kind of value, the floats that are no number and
 *     the largest integers among them;
 *   - a string's and an array's alignment, within the budget and past it;
 *   - a pair of containers met again, and one met inside itself;
 *   - the distance from a to b is the one from b to a, bit for bit.
 */
#include <east/east.h>

#include <math.h>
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

static const EastDistanceMeasure MEASURES[4] = {EAST_DISTANCE_NORMALIZED, EAST_DISTANCE_MAX,
                                                EAST_DISTANCE_L1, EAST_DISTANCE_L2};
static const char *const MEASURE_NAMES[4] = {"normalized", "max", "l1", "l2"};

/* Two floats that are one: the same bits, or both a NaN. */
static bool same(double x, double y)
{
    uint64_t x_bits, y_bits;
    memcpy(&x_bits, &x, sizeof x_bits);
    memcpy(&y_bits, &y, sizeof y_bits);
    return x_bits == y_bits || (isnan(x) && isnan(y));
}

/* A float's normalized distance, as the table has it. */
static double close_to(double x, double y)
{
    return fabs(x - y) / (1.0 + (fabs(x) + fabs(y)));
}

/* Checks the four distances of two values, both ways, and releases the two. */
static void check4(const char *what, EastType *type, EastValue *a, EastValue *b, double normalized,
                   double max, double l1, double l2)
{
    const double want[4] = {normalized, max, l1, l2};
    for (int i = 0; i < 4; i++) {
        double there = east_value_distance_for(type, a, b, MEASURES[i]);
        double back = east_value_distance_for(type, b, a, MEASURES[i]);
        CHECK(same(there, want[i]), "%s, %s: %.17g, expected %.17g", what, MEASURE_NAMES[i], there,
              want[i]);
        CHECK(same(there, back), "%s, %s: %.17g one way, %.17g the other", what, MEASURE_NAMES[i],
              there, back);
        CHECK(east_value_distance_for(type, a, a, MEASURES[i]) == 0.0,
              "%s, %s: a value from itself", what, MEASURE_NAMES[i]);
    }
    east_value_release(a);
    east_value_release(b);
}

static void check_float(const char *what, double x, double y, double normalized, double max,
                        double l1, double l2)
{
    check4(what, &east_float_type, east_float(x), east_float(y), normalized, max, l1, l2);
}

static void check_string(const char *what, const char *x, const char *y, double normalized,
                         double max, double l1, double l2)
{
    check4(what, &east_string_type, east_string(x), east_string(y), normalized, max, l1, l2);
}

/* `count` copies of a two-byte piece. */
static char *repeated(const char *piece, size_t count)
{
    char *text = malloc(2 * count + 1);
    for (size_t i = 0; i < count; i++)
        memcpy(text + 2 * i, piece, 2);
    text[2 * count] = '\0';
    return text;
}

static EastValue *integers(const int64_t *values, size_t count)
{
    EastValue *array = east_array_new(&east_integer_type);
    for (size_t i = 0; i < count; i++) {
        EastValue *v = east_integer(values[i]);
        east_array_push(array, v);
        east_value_release(v);
    }
    return array;
}

static EastValue *floats(const double *values, size_t count)
{
    EastValue *array = east_array_new(&east_float_type);
    for (size_t i = 0; i < count; i++) {
        EastValue *v = east_float(values[i]);
        east_array_push(array, v);
        east_value_release(v);
    }
    return array;
}

/* The integers from `from`, `count` of them. */
static EastValue *range(int64_t from, size_t count)
{
    EastValue *array = east_array_new(&east_integer_type);
    for (size_t i = 0; i < count; i++) {
        EastValue *v = east_integer(from + (int64_t)i);
        east_array_push(array, v);
        east_value_release(v);
    }
    return array;
}

static EastValue *names(const char *const *keys, size_t count)
{
    EastValue *set = east_set_new(&east_string_type);
    for (size_t i = 0; i < count; i++) {
        EastValue *k = east_string(keys[i]);
        east_set_insert(set, k);
        east_value_release(k);
    }
    return set;
}

static EastValue *prices(const char *const *keys, const double *values, size_t count)
{
    EastValue *dict = east_dict_new(&east_string_type, &east_float_type);
    for (size_t i = 0; i < count; i++) {
        EastValue *k = east_string(keys[i]);
        EastValue *v = east_float(values[i]);
        east_dict_set(dict, k, v);
        east_value_release(k);
        east_value_release(v);
    }
    return dict;
}

static void test_scalars(void)
{
    check4("nulls", &east_null_type, east_null(), east_null(), 0, 0, 0, 0);
    check4("booleans", &east_boolean_type, east_boolean(true), east_boolean(false), 1, 1, 1, 1);

    check4("integers", &east_integer_type, east_integer(2), east_integer(3), 1.0 / 6, 1, 1, 1);
    check4("integers of two signs", &east_integer_type, east_integer(-5), east_integer(5),
           10.0 / 11, 1, 10, 10);
    /* The largest: within 1, and their difference whole */
    const double two64 = 18446744073709551616.0;
    check4("the least and the most integer", &east_integer_type, east_integer(INT64_MIN),
           east_integer(INT64_MAX), two64 / (1.0 + two64), 1, two64, two64);
    check4("the two most integers", &east_integer_type, east_integer(INT64_MAX),
           east_integer(INT64_MAX - 1), 1.0 / (1.0 + two64), 1, 1, 1);
    check4("the least integer and itself again", &east_integer_type, east_integer(INT64_MIN),
           east_integer(INT64_MIN), 0, 0, 0, 0);

    check_float("floats", 1, 2, 0.25, 0.5, 1, 1);
    check_float("floats past 1", 100, 101, 1.0 / 202, 1.0 / 101, 1, 1);
    check_float("floats under 1", 1e-12, 0, 1e-12 / (1 + 1e-12), 1e-12, 1e-12, 1e-12);
    check_float("the two zeros", 0.0, -0.0, 0, 0, 0, 0);
    check_float("two NaNs", NAN, NAN, 0, 0, 0, 0);
    check_float("two infinities of a sign", INFINITY, INFINITY, 0, 0, 0, 0);
    check_float("a NaN and a number", NAN, 1, 1, 1, INFINITY, INFINITY);
    check_float("the two infinities", INFINITY, -INFINITY, 1, 1, INFINITY, INFINITY);
    check_float("an infinity and a number", -INFINITY, 1e308, 1, 1, INFINITY, INFINITY);
    check_float("the largest floats", 1e308, -1e308, 1, 2, INFINITY, INFINITY);
    check_float("a large float and its half", 1e308, 1e308 / 2, 0.5 / 1.5, 0.5, 1e308 / 2,
                1e308 / 2);
    check_float("a large float and zero", 1e200, 0, 1, 1, 1e200, 1e200);

    /* A date and time by the milliseconds between the two alone, half at a
     * day apart */
    const double day = 86400000.0;
    check4("datetimes", &east_datetime_type, east_datetime(0), east_datetime(1000),
           1000.0 / (day + 1000.0), 1, 1000, 1000);
    const int64_t from = INT64_C(1767225600000); /* 2026-01-01T00:00:00Z */
    check4("datetimes an hour apart", &east_datetime_type, east_datetime(from),
           east_datetime(from + 3600000), 0.04, 1, 3600000, 3600000);
    check4("datetimes a day apart", &east_datetime_type, east_datetime(from),
           east_datetime(from + 86400000), 0.5, 1, day, day);
    check4("datetimes a week apart", &east_datetime_type, east_datetime(from),
           east_datetime(from + INT64_C(604800000)), 0.875, 1, 7 * day, 7 * day);
    check4("one datetime, in two values", &east_datetime_type, east_datetime(from),
           east_datetime(from), 0, 0, 0, 0);

    /* The same gap is the same distance wherever in time the two are: two
     * days across 1970, in 1900 and in 2099, and at each end of what
     * TypeScript's dates hold */
    const int64_t starts[5] = {INT64_C(-86400000), INT64_C(-2208988800000), INT64_C(4102272000000),
                               INT64_C(-8640000000000000), INT64_C(8640000000000000) - 172800000};
    for (int i = 0; i < 5; i++)
        check4("datetimes two days apart", &east_datetime_type, east_datetime(starts[i]),
               east_datetime(starts[i] + 172800000), 2.0 / 3, 1, 2 * day, 2 * day);

    /* However far apart, under 1 */
    const double span = 17280000000000000.0;
    check4("the first and the last datetime", &east_datetime_type,
           east_datetime(INT64_C(-8640000000000000)), east_datetime(INT64_C(8640000000000000)),
           span / (day + span), 1, span, span);
    CHECK(span / (day + span) < 1.0, "the first and the last datetime: under 1 apart");
}

static void test_strings(void)
{
    check_string("equal strings", "kitten", "kitten", 0, 0, 0, 0);
    check_string("strings", "kitten", "sitting", 3.0 / 7, 1, 3, sqrt(3));
    check_string("a string and none", "", "abc", 1, 1, 3, sqrt(3));
    check_string("a shift", "flaw", "lawn", 2.0 / 4, 1, 2, sqrt(2));
    /* Counted in code points: one of three changed, each of the two four bytes */
    check_string("code points",
                 "a\xF0\x9F\x98\x80"
                 "b",
                 "a\xF0\x9F\x98\x81"
                 "b",
                 1.0 / 3, 1, 1, 1);
    check_string("a code point and three", "\xF0\x9F\x98\x80",
                 "\xF0\x9F\x98\x80\xF0\x9F\x98\x80\xF0\x9F\x98\x80", 2.0 / 3, 1, 2, sqrt(2));

    /* One a shift of the other: two edits when aligned, every position when not */
    char *ab = repeated("ab", 512), *ba = repeated("ba", 512);
    check_string("within the budget", ab, ba, 2.0 / 1024, 1, 2, sqrt(2));
    free(ab);
    free(ba);
    ab = repeated("ab", 600);
    ba = repeated("ba", 600);
    check_string("past the budget", ab, ba, 1, 1, 1200, sqrt(1200));
    free(ab);
    free(ba);

    const uint8_t x[3] = {1, 2, 3}, y[4] = {1, 9, 3, 4}, one[1] = {7};
    check4("blobs", &east_blob_type, east_blob(x, 3), east_blob(y, 4), 2.0 / 4, 1, 2, sqrt(2));
    check4("empty blobs", &east_blob_type, east_blob(x, 0), east_blob(y, 0), 0, 0, 0, 0);
    check4("a blob and none", &east_blob_type, east_blob(x, 0), east_blob(one, 1), 1, 1, 1, 1);
}

static EastValue *float_vector(const double *values, size_t count)
{
    EastValue *v = east_vector_new(&east_float_type, count);
    if (count) memcpy(v->data.vector.data, values, count * sizeof(double));
    return v;
}

static EastValue *float_matrix(size_t rows, size_t cols, const double *values)
{
    EastValue *v = east_matrix_new(&east_float_type, rows, cols);
    if (rows * cols > 0) memcpy(v->data.matrix.data, values, rows * cols * sizeof(double));
    return v;
}

static void test_vectors(void)
{
    EastType *vectors = east_vector_type(&east_float_type);
    /* `far` is no name here: Windows' headers define it as nothing */
    const double a[3] = {1, 2, 3}, b[3] = {1, 2, 5}, zeros[4] = {0, 0, 0, 0}, apart[2] = {3, 4};
    check4("empty vectors", vectors, float_vector(a, 0), float_vector(b, 0), 0, 0, 0, 0);
    check4("vectors", vectors, float_vector(a, 3), float_vector(b, 3), close_to(3, 5) / 3, 2.0 / 5,
           2, 2);
    check4("vectors far apart", vectors, float_vector(zeros, 2), float_vector(apart, 2),
           (0.75 + 0.8) / 2, 1, 7, 5);
    check4("vectors of two lengths", vectors, float_vector(a, 2), float_vector(a, 3), 1.0 / 3, 1,
           INFINITY, INFINITY);

    EastType *integer_vectors = east_vector_type(&east_integer_type);
    EastValue *ia = east_vector_new(&east_integer_type, 2);
    EastValue *ib = east_vector_new(&east_integer_type, 2);
    ((int64_t *)ia->data.vector.data)[0] = 1;
    ((int64_t *)ia->data.vector.data)[1] = 2;
    ((int64_t *)ib->data.vector.data)[0] = 1;
    ((int64_t *)ib->data.vector.data)[1] = 5;
    check4("integer vectors", integer_vectors, ia, ib, (3.0 / 8) / 2, 1, 3, 3);

    EastType *boolean_vectors = east_vector_type(&east_boolean_type);
    EastValue *ba = east_vector_new(&east_boolean_type, 3);
    EastValue *bb = east_vector_new(&east_boolean_type, 3);
    ((bool *)ba->data.vector.data)[0] = true;
    ((bool *)ba->data.vector.data)[2] = true;
    ((bool *)bb->data.vector.data)[0] = true;
    ((bool *)bb->data.vector.data)[1] = true;
    check4("boolean vectors", boolean_vectors, ba, bb, 2.0 / 3, 1, 2, sqrt(2));

    EastType *matrices = east_matrix_type(&east_float_type);
    const double c[4] = {3, 0, 0, 4}, d[4] = {1, 2, 3, 4};
    check4("matrices", matrices, float_matrix(2, 2, zeros), float_matrix(2, 2, c), (0.75 + 0.8) / 4,
           1, 7, 5);
    check4("matrices of two shapes", matrices, float_matrix(1, 4, d), float_matrix(2, 2, d), 1, 1,
           INFINITY, INFINITY);
    check4("empty matrices of two shapes", matrices, float_matrix(0, 3, d), float_matrix(0, 5, d),
           1, 1, INFINITY, INFINITY);
    check4("empty matrices", matrices, float_matrix(0, 3, d), float_matrix(0, 3, d), 0, 0, 0, 0);
}

/* {sku, quantity, price} of the Order type. */
static EastValue *order(EastType *type, const char *sku, int64_t quantity, double price)
{
    const char *fields[3] = {"sku", "quantity", "price"};
    EastValue *v[3] = {east_string(sku), east_integer(quantity), east_float(price)};
    EastValue *s = east_struct_new(fields, v, 3, type);
    for (int i = 0; i < 3; i++)
        east_value_release(v[i]);
    return s;
}

static EastValue *some(EastType *option, double value)
{
    EastValue *v = east_float(value);
    EastValue *s = east_variant_new("some", v, option);
    east_value_release(v);
    return s;
}

static void test_structs_and_variants(void)
{
    const char *fields[3] = {"sku", "quantity", "price"};
    EastType *types[3] = {&east_string_type, &east_integer_type, &east_float_type};
    EastType *orders = east_struct_type(fields, types, 3);
    check4("equal structs", orders, order(orders, "A-1", 2, 9.5), order(orders, "A-1", 2, 9.5), 0,
           0, 0, 0);
    check4("structs", orders, order(orders, "A-1", 2, 9.5), order(orders, "A-2", 3, 9.5),
           (1.0 / 3 + 1.0 / 6) / 3, 1, 2, sqrt(2));
    const double more = 9.5000001 - 9.5;
    check4("structs a little apart", orders, order(orders, "A-1", 2, 9.5),
           order(orders, "A-1", 2, 9.5000001), close_to(9.5, 9.5000001) / 3, more / 9.5000001, more,
           sqrt(more * more));

    const char *cases[2] = {"none", "some"};
    EastType *case_types[2] = {&east_null_type, &east_float_type};
    EastType *option = east_variant_type(cases, case_types, 2);
    check4("two cases", option, some(option, 1), east_variant_new("none", east_null(), option), 1,
           1, 1, 1);
    check4("one case", option, some(option, 1), some(option, 2), 0.125, 0.5, 1, 1);
    /* However far apart two of one case are, they are nearer than two cases */
    check4("one case, far apart", option, some(option, -1e308), some(option, 1e308), 0.5, 2,
           INFINITY, INFINITY);
}

static void test_arrays(void)
{
    EastType *arrays = east_array_type(&east_integer_type);
    const int64_t base[4] = {1, 2, 3, 4}, front[5] = {9, 1, 2, 3, 4}, middle[5] = {1, 2, 9, 3, 4};
    const int64_t back[5] = {1, 2, 3, 4, 9}, fewer[3] = {1, 2, 4}, pair[2] = {1, 5};
    CHECK(same(east_value_distance_for(arrays, NULL, NULL, EAST_DISTANCE_NORMALIZED), 0.0),
          "arrays: no value from itself");
    check4("empty arrays", arrays, integers(base, 0), integers(base, 0), 0, 0, 0, 0);
    check4("an array and none", arrays, integers(base, 0), integers(base, 2), 1, 1, 2, sqrt(2));
    /* One put in counts once, wherever it is put */
    check4("one put in at the front", arrays, integers(base, 4), integers(front, 5), 1.0 / 5, 1,
           8 + 1 + 1 + 1 + 1, sqrt(64 + 1 + 1 + 1 + 1));
    check4("one put in at the middle", arrays, integers(base, 4), integers(middle, 5), 1.0 / 5, 1,
           6 + 1 + 1, sqrt(36 + 1 + 1));
    check4("one put in at the back", arrays, integers(base, 4), integers(back, 5), 1.0 / 5, 1, 1,
           1);
    check4("one taken out", arrays, integers(base, 4), integers(fewer, 3), 1.0 / 4, 1, 1 + 1,
           sqrt(1 + 1));
    /* [1, 2, 3] and [1, 5]: the 2 taken out and the 3 changed, the least there is */
    check4("by position", arrays, integers(base, 3), integers(pair, 2), (1 + 2.0 / 9) / 3, 1, 3 + 1,
           sqrt(9 + 1));

    /* One put in at the front, and each of the others a little off */
    EastType *float_arrays = east_array_type(&east_float_type);
    const double x[3] = {10, 20, 30}, y[4] = {5, 10.5, 20.5, 30.5};
    double aligned = (((1 + close_to(10, 10.5)) + close_to(20, 20.5)) + close_to(30, 30.5)) / 4;
    EastValue *xs = floats(x, 3), *ys = floats(y, 4);
    CHECK(same(east_value_distance_for(float_arrays, xs, ys, EAST_DISTANCE_NORMALIZED), aligned),
          "an array whose every element has changed: %.17g, expected %.17g",
          east_value_distance_for(float_arrays, xs, ys, EAST_DISTANCE_NORMALIZED), aligned);
    CHECK(same(east_value_distance_for(float_arrays, ys, xs, EAST_DISTANCE_NORMALIZED), aligned),
          "an array whose every element has changed, the other way");
    east_value_release(xs);
    east_value_release(ys);

    /* One a shift of the other: one taken out and one put in when aligned,
     * each against its neighbour when not */
    EastValue *a = range(0, 1000), *b = range(1, 1000);
    CHECK(same(east_value_distance_for(arrays, a, b, EAST_DISTANCE_NORMALIZED), 2.0 / 1000),
          "arrays within the budget: %.17g",
          east_value_distance_for(arrays, a, b, EAST_DISTANCE_NORMALIZED));
    east_value_release(a);
    east_value_release(b);
    a = range(0, 1100);
    b = range(1, 1100);
    double by_position = 0.0;
    for (int i = 0; i < 1100; i++)
        by_position += 1.0 / (2 + 2 * i);
    CHECK(same(east_value_distance_for(arrays, a, b, EAST_DISTANCE_NORMALIZED), by_position / 1100),
          "arrays past the budget: %.17g",
          east_value_distance_for(arrays, a, b, EAST_DISTANCE_NORMALIZED));
    CHECK(same(east_value_distance_for(arrays, b, a, EAST_DISTANCE_NORMALIZED), by_position / 1100),
          "arrays past the budget, the other way");
    east_value_release(a);
    east_value_release(b);
}

static void test_sets_and_dicts(void)
{
    EastType *sets = east_set_type(&east_string_type);
    const char *const abc[3] = {"a", "b", "c"}, *const bcd[3] = {"d", "c", "b"};
    const char *const cd[2] = {"c", "d"};
    check4("empty sets", sets, names(abc, 0), names(abc, 0), 0, 0, 0, 0);
    check4("sets", sets, names(abc, 3), names(bcd, 3), 2.0 / 4, 1, 2, sqrt(2));
    check4("a set within another", sets, names(abc, 1), names(abc, 3), 2.0 / 3, 1, 2, sqrt(2));
    check4("sets with no key of both", sets, names(abc, 2), names(cd, 2), 1, 1, 4, 2);

    /* Two of one size, key by key, by the max measure */
    EastType *float_sets = east_set_type(&east_float_type);
    EastValue *x = east_set_new(&east_float_type), *y = east_set_new(&east_float_type);
    const double xs[3] = {3, 1, 2}, ys[3] = {2.0000002, 1, 3};
    for (int i = 0; i < 3; i++) {
        EastValue *kx = east_float(xs[i]), *ky = east_float(ys[i]);
        east_set_insert(x, kx);
        east_set_insert(y, ky);
        east_value_release(kx);
        east_value_release(ky);
    }
    CHECK(same(east_value_distance_for(float_sets, x, y, EAST_DISTANCE_MAX),
               (2.0000002 - 2) / 2.0000002),
          "float sets by max: %.17g", east_value_distance_for(float_sets, x, y, EAST_DISTANCE_MAX));
    east_value_release(x);
    east_value_release(y);

    EastType *dicts = east_dict_type(&east_string_type, &east_float_type);
    const double v12[2] = {1, 2}, v134[3] = {1, 3, 4}, v125[2] = {1, 2.5}, v1[1] = {1};
    const char *const b_only[1] = {"b"};
    check4("empty dicts", dicts, prices(abc, v12, 0), prices(abc, v12, 0), 0, 0, 0, 0);
    check4("dicts", dicts, prices(abc, v12, 2), prices(abc, v134, 3), (1.0 / 6 + 1) / 3, 1, 2,
           sqrt(2));
    check4("dicts of one size", dicts, prices(abc, v12, 2), prices(abc, v125, 2), (0.5 / 5.5) / 2,
           0.5 / 2.5, 0.5, 0.5);
    check4("dicts with no key of both", dicts, prices(abc, v1, 1), prices(b_only, v1, 1), 1, 1, 2,
           sqrt(2));
}

static void test_containers_met_again(void)
{
    /* The one ref twice in each array: its distance counts at both positions */
    EastType *refs = east_ref_type(&east_float_type);
    EastType *cells = east_array_type(refs);
    EastValue *f1 = east_float(1), *f3 = east_float(3);
    EastValue *one = east_ref_new(f1), *three = east_ref_new(f3);
    east_value_release(f1);
    east_value_release(f3);
    EastValue *a = east_array_new(refs), *b = east_array_new(refs);
    east_array_push(a, one);
    east_array_push(a, one);
    east_array_push(b, three);
    east_array_push(b, three);
    check4("a ref", refs, one, three, 0.4, 2.0 / 3, 2, 2);
    check4("a ref met twice", cells, a, b, 0.4, 2.0 / 3, 4, sqrt(8));

    /* A node whose next holds the node: value 1/4, and next's one element is
     * the node again, its value's 1/4 and its next's 0, halved */
    EastType *rec = east_recursive_type_new();
    const char *fields[2] = {"value", "next"};
    EastType *types[2] = {&east_integer_type, east_array_type(rec)};
    EastType *node = east_struct_type(fields, types, 2);
    east_recursive_type_set(rec, node);
    EastValue *loops[2];
    for (int i = 0; i < 2; i++) {
        EastValue *next = east_array_new(rec);
        EastValue *v[2] = {east_integer(i + 1), next};
        loops[i] = east_struct_new(fields, v, 2, node);
        east_array_push(next, loops[i]);
        east_value_release(v[0]);
        east_value_release(next);
    }
    double d = east_value_distance_for(rec, loops[0], loops[1], EAST_DISTANCE_NORMALIZED);
    CHECK(same(d, (0.25 + 0.125) / 2), "a value that holds itself: %.17g", d);
    for (int i = 0; i < 4; i++)
        CHECK(same(east_value_distance_for(rec, loops[0], loops[1], MEASURES[i]),
                   east_value_distance_for(rec, loops[1], loops[0], MEASURES[i])),
              "a value that holds itself, %s: one way and the other", MEASURE_NAMES[i]);
    /* Each holds itself: the cycle collector takes them */
    east_value_release(loops[0]);
    east_value_release(loops[1]);
}

int main(void)
{
    test_scalars();
    test_strings();
    test_vectors();
    test_structs_and_variants();
    test_arrays();
    test_sets_and_dicts();
    test_containers_met_again();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("distance gate: all checks passed\n");
    return 0;
}
