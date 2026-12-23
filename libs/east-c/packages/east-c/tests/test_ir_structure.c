/*
 * IR and type value structure gate.
 *
 * A program (IR) is trusted to be well typed, but its structure is checked
 * where it is loaded, so a damaged or truncated program fails there rather
 * than reading past an array when it runs; and a type value, which data
 * carries, converts in bounded work whatever a beast2 blob aliases. Pins:
 *
 *   1. a matrix literal holds exactly rows x cols items: one that holds more
 *      or fewer, whose dimensions are negative, or whose product does not fit
 *      is refused at load, in TypeScript's words where TypeScript has them;
 *      ir_new_matrix refuses the same; a well-formed one builds and runs;
 *   2. an IR value that holds itself is refused at load instead of
 *      overflowing the stack;
 *   3. a type value whose array holds itself is refused; one whose arrays are
 *      shared 64 levels deep converts at once, each array converted once (it
 *      would visit 2^64 nodes walked as a tree: the timeout catches a walk);
 *      a Recursive wrapper whose inner type is a ref to itself is refused;
 *   4. east_type_to_value leaves no value behind, recursive types included
 *      (the slab's live count, which ASan does not see);
 *   5. east_ir_normalize refuses an entry without a field it writes by index
 *      rather than writing before its array.
 *
 * Run under ASan/LSan (run_leak_check.sh's build-asan configuration) for the
 * conversions' failure paths.
 */
#include <east/east.h>
#include <east/compiler.h>
#include <east/ir_normalize.h>
#include <east/type_of_type.h>
#include <east/value_slab.h>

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

#define INT "{\"type\":\"Integer\",\"value\":null}"
#define NULL_T "{\"type\":\"Null\",\"value\":null}"
#define MAT_INT "{\"type\":\"Matrix\",\"value\":" INT "}"
#define LIT(n)                                                                                     \
    "{\"type\":\"Value\",\"value\":{\"type\":" INT ",\"loc_id\":\"0\",\"value\":{\"type\":"        \
    "\"Integer\",\"value\":\"" n "\"}}}"
#define NEW_MATRIX(values, rows, cols)                                                             \
    "{\"type\":\"NewMatrix\",\"value\":{\"type\":" MAT_INT ",\"loc_id\":\"0\",\"values\":[" values \
    "],\"rows\":\"" rows "\",\"cols\":\"" cols "\"}}"
/* () -> Matrix<Integer> { body } */
#define FN_MATRIX(body)                                                                            \
    "{\"type\":\"Function\",\"value\":{\"type\":{\"type\":\"Function\",\"value\":{\"inputs\":[],"  \
    "\"output\":" MAT_INT "}},\"loc_id\":\"0\",\"captures\":[],\"parameters\":[],\"body\":" body   \
    "}}"

static EastValue *decode_ir(const char *json)
{
    EastValue *v = east_json_decode(json, east_ir_type);
    CHECK(v != NULL, "IR JSON does not decode: %.80s", json);
    return v;
}

/* The program in `json` loaded; NULL when it is refused, with the reason in
 * *why (caller frees). */
static IRNode *load(const char *json, char **why)
{
    *why = NULL;
    EastValue *v = decode_ir(json);
    if (!v) return NULL;
    free(east_builtin_get_error());
    IRNode *ir = east_ir_from_value(v);
    if (!ir) *why = east_builtin_get_error();
    east_value_release(v);
    return ir;
}

static void test_matrix_literals(BuiltinRegistry *builtins)
{
    char *why = NULL;

    /* Three items in a 1x1 matrix: TypeScript's matrix() refuses the shape. */
    IRNode *ir = load(FN_MATRIX(NEW_MATRIX(LIT("1") "," LIT("2") "," LIT("3"), "1", "1")), &why);
    CHECK(ir == NULL, "a 1x1 matrix literal of 3 items loaded");
    CHECK(why && strcmp(why, "Matrix data length 3 does not match shape 1\xc3\x97"
                             "1") == 0,
          "refusal: %s", why ? why : "(none)");
    free(why);
    ir_node_release(ir);

    /* Too few. */
    ir = load(FN_MATRIX(NEW_MATRIX(LIT("1"), "2", "2")), &why);
    CHECK(ir == NULL, "a 2x2 matrix literal of 1 item loaded");
    free(why);
    ir_node_release(ir);

    /* No dimension below zero, even where the product would match. */
    ir = load(FN_MATRIX(NEW_MATRIX(LIT("1"), "-1", "-1")), &why);
    CHECK(ir == NULL, "a -1x-1 matrix literal loaded");
    CHECK(why && strstr(why, "negative dimension"), "refusal: %s", why ? why : "(none)");
    free(why);
    ir_node_release(ir);

    /* A product that does not fit. */
    ir = load(FN_MATRIX(NEW_MATRIX("", "4611686018427387904", "8")), &why);
    CHECK(ir == NULL, "a matrix literal whose rows x cols overflows loaded");
    free(why);
    ir_node_release(ir);

    /* The node constructor holds the same invariant. */
    IRNode *one = ir_value(&east_integer_type, east_null());
    IRNode *items[3] = {one, one, one};
    EastType *mat_t = east_matrix_type(&east_integer_type);
    CHECK(ir_new_matrix(mat_t, items, 3, 1, 1) == NULL, "ir_new_matrix built 3 items as 1x1");
    CHECK(ir_new_matrix(mat_t, items, 2, SIZE_MAX, 2) == NULL,
          "ir_new_matrix built an overflowing shape");
    IRNode *ok = ir_new_matrix(mat_t, items, 3, 3, 1);
    CHECK(ok != NULL, "ir_new_matrix refused 3 items as 3x1");
    ir_node_release(ok);
    ir_node_release(one);

    /* A well-formed literal builds and runs. */
    ir = load(FN_MATRIX(NEW_MATRIX(LIT("1") "," LIT("2") "," LIT("3") "," LIT("4"), "2", "2")),
              &why);
    CHECK(ir != NULL, "a 2x2 matrix literal of 4 items was refused: %s", why ? why : "");
    free(why);
    if (ir) {
        char *err = NULL;
        EastCompiledFn *fn = east_compile_fn(ir, NULL, builtins, &err);
        CHECK(fn != NULL, "compile failed: %s", err ? err : "");
        free(err);
        if (fn) {
            EvalResult r = east_call(fn, NULL, 0);
            CHECK(r.status == EVAL_OK && r.value && r.value->kind == EAST_VAL_MATRIX,
                  "the matrix literal did not evaluate");
            if (r.status == EVAL_OK && r.value && r.value->kind == EAST_VAL_MATRIX) {
                const int64_t *data = (const int64_t *)r.value->data.matrix.data;
                CHECK(r.value->data.matrix.rows == 2 && r.value->data.matrix.cols == 2 &&
                          data[0] == 1 && data[3] == 4,
                      "the matrix holds the wrong elements");
                east_value_release(r.value);
            }
            eval_result_free(&r);
            east_compiled_fn_free(fn);
        }
        ir_node_release(ir);
    }
}

/* A Block whose statements array holds the Block itself, as a beast2 blob can
 * spell by aliasing an array inside itself. */
static void test_ir_holding_itself(void)
{
    EastValue *block = decode_ir(
        "{\"type\":\"Block\",\"value\":{\"type\":" NULL_T ",\"loc_id\":\"0\",\"statements\":["
        "{\"type\":\"Block\",\"value\":{\"type\":" NULL_T ",\"loc_id\":\"0\",\"statements\":[]}}"
        "]}}");
    if (!block) return;
    EastValue *stmts = east_struct_get_field_idx(block->data.variant.value, 2);
    EastValue *inner = stmts->data.array.items[0];
    east_value_retain(block);
    stmts->data.array.items[0] = block;
    east_value_release(inner);

    free(east_builtin_get_error());
    IRNode *ir = east_ir_from_value(block);
    char *why = east_builtin_get_error();
    CHECK(ir == NULL, "an IR value that holds itself loaded");
    CHECK(why && strstr(why, "nested too deeply"), "refusal: %s", why ? why : "(none)");
    free(why);
    ir_node_release(ir);

    /* Break the cycle so the value can go: the array's reference, then ours. */
    stmts->data.array.items[0] = east_null();
    east_value_release(block);
    east_value_release(block);
}

/* The inner variant of EastTypeType, and the struct each field of a Struct
 * type value is: {name: String, type: EastTypeType}. */
static EastType *type_variant(void)
{
    return east_type_type->data.recursive.node;
}

static EastType *field_struct_type(void)
{
    EastType *vt = type_variant();
    size_t at = east_variant_type_case_idx(vt, "Struct");
    return vt->data.variant.cases[at].type->data.element;
}

/* Struct(fields), the reference to `fields` taken. */
static EastValue *struct_type_value(EastValue *fields)
{
    EastValue *v = east_variant_new("Struct", fields, type_variant());
    east_value_release(fields);
    return v;
}

/* A {name, type} field, the reference to `type_v` taken. */
static EastValue *field(const char *name, EastValue *type_v)
{
    const char *names[] = {"name", "type"};
    EastValue *n = east_string(name);
    EastValue *vals[] = {n, type_v};
    EastValue *f = east_struct_new(names, vals, 2, field_struct_type());
    east_value_release(n);
    east_value_release(type_v);
    return f;
}

static void push_owned(EastValue *arr, EastValue *item)
{
    east_array_push(arr, item);
    east_value_release(item);
}

static void test_type_values(void)
{
    EastType *field_t = field_struct_type();

    /* A fields array whose one field's type is a Struct of that same array.
     * We hold one reference to each of `fields` and `self` throughout. */
    EastValue *fields = east_array_new(field_t);
    east_value_retain(fields); /* the one struct_type_value takes */
    EastValue *self = struct_type_value(fields);
    east_value_retain(self); /* the one the field takes */
    push_owned(fields, field("a", self));
    free(east_builtin_get_error());
    EastType *t = east_type_from_value(self);
    char *why = east_builtin_get_error();
    CHECK(t == NULL, "a type value that holds itself converted");
    CHECK(why && strstr(why, "holds itself"), "refusal: %s", why ? why : "(none)");
    free(why);
    /* Break the cycle: the field's type back to Integer, its reference to
     * `self` dropped; then ours. */
    EastValue *f0 = fields->data.array.items[0];
    EastValue *held = f0->data.struct_.field_values[1];
    f0->data.struct_.field_values[1] = east_variant_new("Integer", east_null(), type_variant());
    east_value_release(held);
    east_value_release(self);
    east_value_release(fields);

    /* 64 levels, each a fields array of two fields whose types are both a
     * Struct of the level below: a 2^64-node tree spelled in a few hundred
     * values. */
    EastValue *below = east_array_new(field_t);
    push_owned(below, field("leaf", east_variant_new("Integer", east_null(), type_variant())));
    for (int level = 0; level < 64; level++) {
        EastValue *above = east_array_new(field_t);
        east_value_retain(below);
        push_owned(above, field("l", struct_type_value(below)));
        push_owned(above, field("r", struct_type_value(below)));
        below = above;
    }
    EastValue *top = struct_type_value(below);
    t = east_type_from_value(top);
    CHECK(t != NULL && t->kind == EAST_TYPE_STRUCT && t->data.struct_.num_fields == 2,
          "a type value of shared arrays did not convert");
    if (t && t->kind == EAST_TYPE_STRUCT && t->data.struct_.num_fields == 2)
        CHECK(t->data.struct_.fields[0].type == t->data.struct_.fields[1].type,
              "a shared array converted to two types");
    east_value_release(top);

    /* wrapper({1, ref(1)}): a recursive type that stands for no type. */
    EastValue *v = east_json_decode(
        "{\"type\":\"Recursive\",\"value\":{\"type\":\"wrapper\",\"value\":{\"id\":\"1\","
        "\"inner\":{\"type\":\"Recursive\",\"value\":{\"type\":\"ref\",\"value\":\"1\"}}}}}",
        east_type_type);
    CHECK(v != NULL, "the recursive type value does not decode");
    if (v) {
        free(east_builtin_get_error());
        t = east_type_from_value(v);
        why = east_builtin_get_error();
        CHECK(t == NULL, "a Recursive wrapper whose inner type is itself converted");
        CHECK(why && strstr(why, "stands for no type"), "refusal: %s", why ? why : "(none)");
        free(why);
        east_value_release(v);
    }
}

static void test_type_to_value_leaves_nothing(void)
{
    /* Composite: a Struct of a Dict, an Array, a Function and a Variant. */
    EastType *opt = east_variant_type((const char *[]){"none", "some"},
                                      (EastType *[]){&east_null_type, &east_integer_type}, 2);
    EastType *fn = east_function_type((EastType *[]){&east_string_type}, 1, opt);
    EastType *composite =
        east_struct_type((const char *[]){"d", "a", "f"},
                         (EastType *[]){east_dict_type(&east_string_type, &east_float_type),
                                        east_array_type(east_array_type(&east_integer_type)), fn},
                         3);
    /* Recursive: Tree = Variant{leaf: Integer, node: Array<Tree>}. */
    EastType *tree = east_recursive_type_new();
    EastType *node =
        east_variant_type((const char *[]){"leaf", "node"},
                          (EastType *[]){&east_integer_type, east_array_type(tree)}, 2);
    east_recursive_type_set(tree, node);
    tree = east_recursive_type_intern(tree);
    EastType *both = east_struct_type((const char *[]){"c", "t"},
                                      (EastType *[]){composite, east_array_type(tree)}, 2);
    CHECK(both != NULL, "the types do not build");
    if (!both) return;

    /* The first conversion may make the descriptors' shared values once. */
    east_value_release(east_type_to_value(both));
    size_t before = east_value_slab_stats().live;
    for (int i = 0; i < 4; i++) {
        EastValue *v = east_type_to_value(both);
        CHECK(v != NULL, "east_type_to_value failed");
        EastType *back = v ? east_type_from_value(v) : NULL;
        CHECK(back && east_type_equal(back, both), "the type does not round-trip");
        east_value_release(v);
    }
    size_t after = east_value_slab_stats().live;
    CHECK(after == before, "east_type_to_value left %zu values behind", after - before);
}

/* A Struct IR node whose one entry lacks the `value` field the normalizer
 * writes by index — no IRType value, but one east_ir_normalize is handed. */
static void test_normalize_refuses_missing_field(void)
{
    EastType *entry_t =
        east_struct_type((const char *[]){"name"}, (EastType *[]){&east_string_type}, 1);
    EastType *payload_t = east_struct_type(
        (const char *[]){"type", "loc_id", "fields"},
        (EastType *[]){&east_null_type, &east_integer_type, east_array_type(entry_t)}, 3);
    EastType *node_t = east_variant_type((const char *[]){"Struct"}, (EastType *[]){payload_t}, 1);

    EastValue *name = east_string("a");
    EastValue *entry = east_struct_new((const char *[]){"name"}, &name, 1, entry_t);
    EastValue *entries = east_array_new(entry_t);
    east_array_push(entries, entry);
    EastValue *loc = east_integer(0);
    EastValue *vals[] = {east_null(), loc, entries};
    EastValue *payload =
        east_struct_new((const char *[]){"type", "loc_id", "fields"}, vals, 3, payload_t);
    EastValue *node = east_variant_new("Struct", payload, node_t);

    EastValue *out = east_ir_normalize(node);
    CHECK(out == NULL, "a Struct entry without its value normalized");
    east_value_release(out);

    east_value_release(node);
    east_value_release(payload);
    east_value_release(loc);
    east_value_release(entries);
    east_value_release(entry);
    east_value_release(name);
}

int main(void)
{
    east_type_of_type_init();
    BuiltinRegistry *builtins = builtin_registry_new();
    east_register_all_builtins(builtins);

    test_matrix_literals(builtins);
    test_ir_holding_itself();
    test_type_values();
    test_type_to_value_leaves_nothing();
    test_normalize_refuses_missing_field();

    builtin_registry_free(builtins);
    east_type_registry_clear();
    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("test_ir_structure: OK\n");
    return 0;
}
