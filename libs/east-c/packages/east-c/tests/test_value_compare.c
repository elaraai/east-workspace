/*
 * Value ordering gate.
 *
 * east_value_compare is the order behind every Set and Dict, and that order
 * is the canonical wire order the TypeScript, Python and C runtimes all pin
 * through the compliance corpus. Two trims make the common compare cheaper
 * without moving a single result, and this gate pins the results they must
 * not move:
 *
 *   - two structs that borrow their names from one interned type skip the
 *     per-field name compare (the names are the same pointers); a struct
 *     carrying its own copied names — in the type's order or another —
 *     still compares name-then-value exactly as before;
 *   - a same-kind compare no longer ranks both kinds first; kinds still
 *     rank in the documented order when they differ.
 *
 * It also pins east_dict_find, the single search behind the keyed reads
 * that used to ask `has` and then `get`, and the order of Vectors and
 * Matrices (#2109): element by element, as numbers, and a Vector then by its
 * length, a Matrix first by its rows and columns. They were ordered by length
 * and then by the bytes of their elements, so a Set of them held an order no
 * other runtime reads, and Less, which had the rule of its own, disagreed
 * with a sort.
 */
#include <east/builtins.h>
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

static int sign(int c)
{
    return c < 0 ? -1 : c > 0 ? 1 : 0;
}

/* {a: x, b: y} in the given name order, stamped with `type` (or NULL). */
static EastValue *pair(const char *n0, int64_t v0, const char *n1, int64_t v1, EastType *type)
{
    const char *names[2] = {n0, n1};
    EastValue *v[2] = {east_integer(v0), east_integer(v1)};
    EastValue *s = east_struct_new(names, v, 2, type);
    east_value_release(v[0]);
    east_value_release(v[1]);
    return s;
}

static void test_struct_names(void)
{
    const char *names[2] = {"a", "b"};
    EastType *types[2] = {&east_integer_type, &east_integer_type};
    EastType *ab = east_struct_type(names, types, 2);

    EastValue *borrowed_12 = pair("a", 1, "b", 2, ab); /* borrows names from ab */
    EastValue *borrowed_13 = pair("a", 1, "b", 3, ab);
    EastValue *copied_12 = pair("a", 1, "b", 2, NULL); /* own copies, same order */
    EastValue *swapped_21 = pair("b", 2, "a", 1, ab);  /* own copies, other order */
    CHECK(borrowed_12->data.struct_.field_names == NULL && copied_12->data.struct_.field_names &&
              swapped_21->data.struct_.field_names,
          "struct names: borrowed / copied / swapped shapes as intended");

    /* Same type, both borrowed: value order decides. */
    CHECK(sign(east_value_compare(borrowed_12, borrowed_13)) == -1 &&
              sign(east_value_compare(borrowed_13, borrowed_12)) == 1 &&
              east_value_compare(borrowed_12, borrowed_12) == 0,
          "struct names: borrowed values order by field values");

    /* Borrowed vs copied with equal names: equal names, then values — the
     * copied value compares equal to its borrowed twin. */
    CHECK(east_value_compare(borrowed_12, copied_12) == 0 &&
              east_value_compare(copied_12, borrowed_12) == 0,
          "struct names: a copied-names twin compares equal to the borrowed one");
    CHECK(sign(east_value_compare(copied_12, borrowed_13)) == -1,
          "struct names: copied vs borrowed still orders by values");

    /* A swapped field order compares its first NAME first: "b" > "a", so the
     * swapped value sorts after every {a, b} value regardless of values. */
    CHECK(sign(east_value_compare(swapped_21, borrowed_12)) == 1 &&
              sign(east_value_compare(borrowed_12, swapped_21)) == -1 &&
              sign(east_value_compare(swapped_21, copied_12)) == 1,
          "struct names: a differing field order still compares by name first");

    /* Equality follows the same rules. */
    CHECK(east_value_equal(borrowed_12, copied_12) && !east_value_equal(borrowed_12, swapped_21),
          "struct names: equality agrees with ordering");

    east_value_release(borrowed_12);
    east_value_release(borrowed_13);
    east_value_release(copied_12);
    east_value_release(swapped_21);
}

static void test_kind_rank(void)
{
    /* NULL < BOOLEAN < INTEGER < FLOAT < STRING < DATETIME < BLOB */
    EastValue *b = east_boolean(true);
    EastValue *i = east_integer(-5);
    EastValue *f = east_float(-1e9);
    EastValue *s = east_string("");
    EastValue *d = east_datetime(0);
    EastValue *n = east_null();
    EastValue *order[6] = {n, b, i, f, s, d};
    for (int x = 0; x < 6; x++) {
        for (int y = 0; y < 6; y++) {
            int c = sign(east_value_compare(order[x], order[y]));
            int want = x < y ? -1 : x > y ? 1 : 0;
            CHECK(c == want, "kind rank: order[%d] vs order[%d] gave %d, expected %d", x, y, c,
                  want);
        }
    }
    east_value_release(b);
    east_value_release(i);
    east_value_release(f);
    east_value_release(s);
    east_value_release(d);
}

static void test_dict_find(void)
{
    EastValue *dict = east_dict_new(&east_integer_type, &east_string_type);
    EastValue *k1 = east_integer(1), *k2 = east_integer(2), *k3 = east_integer(3);
    EastValue *one = east_string("one"), *two = east_string("two");
    east_dict_set(dict, k1, one);
    east_dict_set(dict, k2, two);

    EastValue *out = (EastValue *)1;
    CHECK(east_dict_find(dict, k1, &out) && out == one, "dict find: a present key and its value");
    CHECK(east_dict_find(dict, k2, &out) && out == two, "dict find: the other key");
    out = (EastValue *)1;
    CHECK(!east_dict_find(dict, k3, &out) && out == NULL, "dict find: an absent key clears out");
    CHECK(east_dict_find(dict, k1, NULL), "dict find: a NULL out is a membership test");
    CHECK(east_dict_find(dict, k1, &out) == east_dict_has(dict, k1) &&
              east_dict_find(dict, k3, &out) == east_dict_has(dict, k3),
          "dict find: agrees with has");
    CHECK(!east_dict_find(k1, k1, &out), "dict find: a non-dict answers absent");

    east_value_release(dict);
    east_value_release(k1);
    east_value_release(k2);
    east_value_release(k3);
    east_value_release(one);
    east_value_release(two);
}

static EastValue *integers(size_t n, const int64_t *of)
{
    EastValue *v = east_vector_new(&east_integer_type, n);
    if (n > 0) memcpy(v->data.vector.data, of, n * sizeof *of);
    return v;
}

static EastValue *floats(size_t n, const double *of)
{
    EastValue *v = east_vector_new(&east_float_type, n);
    if (n > 0) memcpy(v->data.vector.data, of, n * sizeof *of);
    return v;
}

static EastValue *matrix(size_t rows, size_t cols, const double *of)
{
    EastValue *m = east_matrix_new(&east_float_type, rows, cols);
    if (rows * cols > 0) memcpy(m->data.matrix.data, of, rows * cols * sizeof *of);
    return m;
}

/* The answer of a builtin over two values of `type`. */
static bool ask(BuiltinRegistry *reg, const char *name, EastType *type, EastValue *a, EastValue *b)
{
    EastValue *args[2] = {a, b};
    EastValue *r = builtin_registry_get(reg, name, &type, 1)(args, 2);
    bool yes = r && r->kind == EAST_VAL_BOOLEAN && r->data.boolean;
    east_value_release(r);
    return yes;
}

/* `n` values of `type`, each to come before the next: by east_value_compare,
 * by Less and Equal, and, given to a set the other way round, in it. */
static void check_ascending(BuiltinRegistry *reg, const char *what, EastType *type,
                            EastValue **order, size_t n)
{
    EastValue *set = east_set_new(type);
    for (size_t x = n; x-- > 0;)
        east_set_insert(set, order[x]);
    CHECK(east_set_len(set) == n, "%s: a set of %zu holds %zu", what, n, east_set_len(set));
    for (size_t x = 0; x < n; x++) {
        CHECK(east_set_len(set) == n && east_set_at(set, x) == order[x],
              "%s: a set holds another at %zu", what, x);
        for (size_t y = 0; y < n; y++) {
            int c = sign(east_value_compare(order[x], order[y]));
            int want = x < y ? -1 : x > y ? 1 : 0;
            CHECK(c == want, "%s: %zu against %zu gave %d, expected %d", what, x, y, c, want);
            CHECK(ask(reg, "Less", type, order[x], order[y]) == (want < 0),
                  "%s: Less of %zu and %zu", what, x, y);
            CHECK(ask(reg, "Equal", type, order[x], order[y]) == (want == 0) &&
                      east_value_equal(order[x], order[y]) == (want == 0),
                  "%s: Equal of %zu and %zu", what, x, y);
        }
    }
    east_value_release(set);
    for (size_t x = 0; x < n; x++)
        east_value_release(order[x]);
}

static void test_vectors_and_matrices(void)
{
    BuiltinRegistry *reg = builtin_registry_new();
    east_register_all_builtins(reg);

    EastValue *of_integers[] = {
        integers(0, NULL),
        integers(1, (int64_t[]){INT64_MIN}),
        integers(1, (int64_t[]){-1}),
        integers(1, (int64_t[]){1}),
        integers(2, (int64_t[]){1, 5}),
        integers(2, (int64_t[]){2, 0}),
        integers(1, (int64_t[]){256}),
    };
    check_ascending(reg, "vectors of integers", east_vector_type(&east_integer_type), of_integers,
                    sizeof of_integers / sizeof of_integers[0]);

    EastValue *of_floats[] = {
        floats(0, NULL),
        floats(1, (double[]){-INFINITY}),
        floats(1, (double[]){-2.0}),
        floats(1, (double[]){-0.0}),
        floats(1, (double[]){0.0}),
        floats(2, (double[]){0.1, 9.0}),
        floats(1, (double[]){1.5}),
        floats(1, (double[]){3.0}),
        floats(2, (double[]){3.0, NAN}),
        floats(1, (double[]){NAN}),
    };
    check_ascending(reg, "vectors of floats", east_vector_type(&east_float_type), of_floats,
                    sizeof of_floats / sizeof of_floats[0]);

    EastValue *of_rows[] = {
        matrix(0, 3, NULL),
        matrix(1, 1, (double[]){256.0}),
        matrix(1, 2, (double[]){-1.0, 0.0}),
        matrix(1, 2, (double[]){1.0, 0.5}),
        matrix(1, 2, (double[]){1.0, 3.0}),
        matrix(2, 1, (double[]){-7.0, 0.0}),
    };
    check_ascending(reg, "matrices", east_matrix_type(&east_float_type), of_rows,
                    sizeof of_rows / sizeof of_rows[0]);

    /* Every NaN is one NaN, whatever bits a computation leaves it. */
    EastValue *quiet = floats(2, (double[]){NAN, 1.0});
    EastValue *signed_nan = floats(2, (double[]){-NAN, 1.0});
    EastType *type = east_vector_type(&east_float_type);
    CHECK(memcmp(quiet->data.vector.data, signed_nan->data.vector.data, sizeof(double)) != 0,
          "the two NaNs have bits of their own");
    CHECK(east_value_equal(quiet, signed_nan) && east_value_compare(quiet, signed_nan) == 0,
          "vectors of two NaNs are equal, and level");
    CHECK(ask(reg, "Equal", type, quiet, signed_nan) && !ask(reg, "Less", type, quiet, signed_nan),
          "and to Equal and Less");
    east_value_release(quiet);
    east_value_release(signed_nan);
    builtin_registry_free(reg);
}

int main(void)
{
    test_struct_names();
    test_kind_rank();
    test_vectors_and_matrices();
    test_dict_find();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("value compare gate: all checks passed\n");
    return 0;
}
