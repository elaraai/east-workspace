/*
 * What the type constructors cost, counted in comparisons
 * (east_type_compares), never in time, and the answers they give.
 *
 *   - Interning a recursive type compares it only with interned types of its
 *     shape, so interning many distinct ones costs in proportion to how many,
 *     not to its square; a type equal to an interned one — under
 *     east_type_equal, a wrapper written inside its own body included — still
 *     interns to that one, and distinct ones stay distinct.
 *   - A variant's cases are put in East's order (by name, as strings by code
 *     point) in comparisons growing as count log count when they come in
 *     another order, and one each when they already ascend; two named alike
 *     keep the order they came in.
 */
#include <east/east.h>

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

/* μ self. Struct{<name>: Array<self>}, interned */
static EastType *named_rec(const char *name)
{
    EastType *rec = east_recursive_type_new();
    const char *names[1] = {name};
    EastType *types[1] = {east_array_type(rec)};
    east_recursive_type_set(rec, east_struct_type(names, types, 1));
    return east_recursive_type_intern(rec);
}

#define DISTINCT 2000

static void test_recursive_intern(void)
{
    static EastType *made[DISTINCT];
    char name[32];

    size_t before = east_type_compares();
    for (int i = 0; i < DISTINCT; i++) {
        snprintf(name, sizeof name, "field_%d", i);
        made[i] = named_rec(name);
    }
    size_t spent = east_type_compares() - before;
    CHECK(spent < DISTINCT, "%d distinct recursive types interned in %zu comparisons", DISTINCT,
          spent);

    bool distinct = true;
    for (int i = 1; i < DISTINCT; i++)
        distinct = distinct && made[i] != made[i - 1];
    CHECK(distinct, "distinct recursive types stay distinct");

    /* Each built again interns to the one already there. */
    before = east_type_compares();
    bool same = true;
    for (int i = 0; i < DISTINCT; i++) {
        snprintf(name, sizeof name, "field_%d", i);
        same = same && named_rec(name) == made[i];
    }
    spent = east_type_compares() - before;
    CHECK(same, "a recursive type built again interns to the one interned first");
    CHECK(spent <= 2 * (size_t)DISTINCT, "%d built again interned in %zu comparisons", DISTINCT,
          spent);

    /* μx. Array<x>, and μy. Array<μz. Array<z>>: equal under east_type_equal,
     * with different type tables, so different ids — one canonical type. */
    EastType *flat = east_recursive_type_new();
    east_recursive_type_set(flat, east_array_type(flat));
    flat = east_recursive_type_intern(flat);
    EastType *inner = east_recursive_type_new();
    east_recursive_type_set(inner, east_array_type(inner));
    EastType *outer = east_recursive_type_new();
    east_recursive_type_set(outer, east_array_type(inner));
    CHECK(east_type_equal(outer, flat), "the two spellings are one type");
    CHECK(east_type_structural_id(outer) != east_type_structural_id(flat),
          "whose tables, and so ids, differ");
    CHECK(east_recursive_type_intern(outer) == flat, "and it interns to the one interned first");
}

static char *case_name(int i)
{
    char buf[32];
    snprintf(buf, sizeof buf, "case_%06d", i);
    return strdup(buf);
}

#define CASES 20000

static void test_variant_order(void)
{
    char **names = malloc(CASES * sizeof(char *));
    EastType **types = malloc(CASES * sizeof(EastType *));
    if (!names || !types) {
        CHECK(false, "memory for the cases");
        free(names);
        free(types);
        return;
    }
    for (int i = 0; i < CASES; i++) {
        names[i] = case_name(CASES - 1 - i);
        types[i] = i % 2 ? &east_integer_type : &east_string_type;
    }

    /* Descending: sorted, in comparisons growing as count log count. */
    size_t before = east_type_compares();
    EastType *descending = east_variant_type((const char **)names, types, CASES);
    size_t spent = east_type_compares() - before;
    size_t log2 = 0;
    for (size_t n = CASES; n > 1; n >>= 1)
        log2++;
    CHECK(descending != NULL, "a variant of %d cases is made", CASES);
    CHECK(spent <= 4 * (size_t)CASES * (log2 + 1),
          "%d cases given descending were ordered in %zu comparisons", CASES, spent);
    bool ordered = descending != NULL;
    for (size_t i = 1; ordered && i < descending->data.variant.num_cases; i++)
        ordered = strcmp(descending->data.variant.cases[i - 1].name,
                         descending->data.variant.cases[i].name) < 0;
    CHECK(ordered, "and are in East's order");
    if (descending)
        CHECK(descending->data.variant.cases[0].type == &east_integer_type,
              "each case keeping its own type");

    /* Ascending: one comparison each, and the same type. */
    for (int i = 0; i < CASES / 2; i++) {
        char *n = names[i];
        names[i] = names[CASES - 1 - i];
        names[CASES - 1 - i] = n;
        EastType *t = types[i];
        types[i] = types[CASES - 1 - i];
        types[CASES - 1 - i] = t;
    }
    before = east_type_compares();
    EastType *ascending = east_variant_type((const char **)names, types, CASES);
    spent = east_type_compares() - before;
    CHECK(spent == CASES - 1, "%d cases given in order cost %zu comparisons", CASES, spent);
    CHECK(ascending == descending, "and are the type the descending ones made");

    for (int i = 0; i < CASES; i++)
        free(names[i]);
    free(names);
    free(types);

    /* Two named alike keep the order they came in. */
    const char *twice[3] = {"b", "a", "b"};
    EastType *twice_types[3] = {&east_integer_type, &east_string_type, &east_boolean_type};
    EastType *v = east_variant_type(twice, twice_types, 3);
    CHECK(v && v->data.variant.num_cases == 3 && strcmp(v->data.variant.cases[0].name, "a") == 0 &&
              v->data.variant.cases[1].type == &east_integer_type &&
              v->data.variant.cases[2].type == &east_boolean_type,
          "two cases named alike keep the order they came in");
    const char *again[3] = {"b", "b", "a"};
    EastType *again_types[3] = {&east_boolean_type, &east_integer_type, &east_string_type};
    v = east_variant_type(again, again_types, 3);
    CHECK(v && v->data.variant.cases[1].type == &east_boolean_type &&
              v->data.variant.cases[2].type == &east_integer_type,
          "in either order they came in");
}

int main(void)
{
    test_recursive_intern();
    test_variant_order();
    east_type_registry_clear();

    if (failures > 0) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("type construction gate: all checks passed\n");
    return 0;
}
