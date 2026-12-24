/*
 * GC pacing + pure-data untracking gate (issue #437).
 *
 * Two properties, each of which shipped as a real quadratic build, and a third
 * that shipped as memory a running program never got back:
 *
 *   1. Full collections are paced on OLD-GENERATION GROWTH, not on a fixed
 *      allocation interval. A fixed interval walks the whole live graph every
 *      N allocations while a large structure is still being built — O(N·A)
 *      for A allocations reaching N live values (CPython bpo-4074). The gate
 *      builds a large live set of tracked values through the scheduled-
 *      collection path and asserts the number of full passes stays on the
 *      geometric schedule (O(log growth)), not the linear one.
 *
 *   2. Structs and variants whose TYPE cannot participate in a reference
 *      cycle (no Function or Ref transitively, and no type recursion — see
 *      east_type_can_cycle) are not tracked at all, so immutable row-shaped
 *      data never enters the collector. Everything else stays conservatively
 *      tracked: mutable containers (their contents change through unguarded
 *      attach sites, and several builtins stamp placeholder element types on
 *      results), recursive types (in-place container mutation can close a
 *      pure-data cycle), NULL/unknown types, and variants whose payload is
 *      itself tracked (their stamp can lie). The gate asserts the
 *      classification, the tracking decisions, that a lying-stamped variant
 *      stays tracked, and that real cycles — including one through a
 *      placeholder-typed array — are still collected.
 *
 *   3. Garbage a running program makes is collected while it runs (#2106). A
 *      pass that ends in `continue` skipped its loop's safe point, and a
 *      builtin's callback reached none, so a program whose every pass left a
 *      value holding itself kept all of them until its outermost call
 *      returned. The gate runs each kind of loop, and builtins that call
 *      back, over passes that each leave one, and reads the tracked count
 *      from inside the last of them.
 *
 * Run under ASan/LSan (wired into `make leak-check`, which runs these gates
 * in the build-asan tree): a wrongly-untracked value that was part of a
 * cycle surfaces there as a leak.
 */
#include <east/compiler.h>
#include <east/east.h>
#include <east/gc.h>
#include <east/ir.h>

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

#define CHECK(cond, msg)                                                                           \
    do {                                                                                           \
        if (!(cond)) {                                                                             \
            fprintf(stderr, "FAIL: %s (%s:%d)\n", msg, __FILE__, __LINE__);                        \
            failures++;                                                                            \
        }                                                                                          \
    } while (0)

/* Struct{a: String, b: Float} — pure data. */
static EastType *pure_row_type(void)
{
    const char *names[2] = {"a", "b"};
    EastType *types[2] = {&east_string_type, &east_float_type};
    return east_struct_type(names, types, 2);
}

/* Recursive pure-data list: List = Recursive(self => Variant{ cons:
 * Struct{head: Integer, tail: self}, nil: Null }). The type graph is
 * genuinely cyclic — classification must terminate, and must answer "can
 * cycle": recursion admits a value cycle through in-place container
 * mutation even with no Ref or Function in the type. */
static EastType *pure_list_type(void)
{
    EastType *rec = east_recursive_type_new();
    const char *field_names[2] = {"head", "tail"};
    EastType *field_types[2] = {&east_integer_type, rec};
    EastType *cons = east_struct_type(field_names, field_types, 2);
    const char *case_names[2] = {"nil", "cons"};
    EastType *case_types[2] = {&east_null_type, cons};
    EastType *inner = east_variant_type(case_names, case_types, 2);
    east_recursive_type_set(rec, inner);
    return east_recursive_type_intern(rec);
}

static void test_can_cycle_classification(void)
{
    CHECK(!east_type_can_cycle(&east_integer_type), "Integer cannot cycle");
    CHECK(!east_type_can_cycle(&east_string_type), "String cannot cycle");
    CHECK(east_type_can_cycle(NULL), "NULL type is conservatively cyclic");

    EastType *row = pure_row_type();
    CHECK(!east_type_can_cycle(row), "Struct{String,Float} cannot cycle");
    CHECK(!east_type_can_cycle(east_array_type(row)), "Array<pure struct> cannot cycle");
    CHECK(!east_type_can_cycle(east_dict_type(&east_string_type, east_array_type(row))),
          "Dict<String, Array<pure struct>> cannot cycle");
    CHECK(!east_type_can_cycle(east_vector_type(&east_float_type)), "Vector<Float> cannot cycle");

    /* DAG sharing is not recursion: two fields of the same interned type. */
    {
        const char *names[2] = {"x", "y"};
        EastType *types[2] = {row, row};
        CHECK(!east_type_can_cycle(east_struct_type(names, types, 2)),
              "shared (diamond) subtree is not a back-edge");
    }

    CHECK(east_type_can_cycle(east_ref_type(&east_integer_type)), "Ref<Integer> can cycle");
    CHECK(east_type_can_cycle(east_array_type(east_ref_type(&east_integer_type))),
          "Array<Ref<Integer>> can cycle");
    EastType *fn = east_function_type(NULL, 0, &east_integer_type);
    CHECK(east_type_can_cycle(fn), "Function can cycle");
    {
        const char *names[1] = {"f"};
        EastType *types[1] = {fn};
        CHECK(east_type_can_cycle(east_struct_type(names, types, 1)), "Struct{Function} can cycle");
    }

    /* Recursion — with or without Ref — is conservatively cycle-capable. */
    CHECK(east_type_can_cycle(pure_list_type()), "recursive pure list can cycle (mutation)");
    CHECK(east_type_can_cycle(pure_list_type()), "memoised recursive answer is stable");

    /* A Recursive wrapper whose node never refers back is not a back-edge. */
    {
        EastType *rec = east_recursive_type_new();
        east_recursive_type_set(rec, &east_integer_type);
        CHECK(!east_type_can_cycle(rec), "non-self-referential wrapper stays acyclic");
    }

    /* Mutual recursion through a second wrapper is a back-edge too. */
    {
        EastType *outer = east_recursive_type_new();
        const char *names[1] = {"next"};
        EastType *types[1] = {outer};
        EastType *inner_struct = east_struct_type(names, types, 1);
        EastType *inner = east_recursive_type_new();
        east_recursive_type_set(inner, inner_struct);
        const char *onames[1] = {"child"};
        EastType *otypes[1] = {inner};
        east_recursive_type_set(outer, east_struct_type(onames, otypes, 1));
        CHECK(east_type_can_cycle(outer), "mutually recursive wrappers can cycle");
    }

    /* Querying an unclosed wrapper answers true WITHOUT memoising: after the
     * node is set to a non-referring pure type, the answer must update. */
    {
        EastType *rec = east_recursive_type_new();
        CHECK(east_type_can_cycle(rec), "unclosed wrapper is conservatively cyclic");
        east_recursive_type_set(rec, &east_float_type);
        CHECK(!east_type_can_cycle(rec), "the conservative pre-set answer was not memoised");
    }
}

static void test_pure_data_is_untracked(void)
{
    east_gc_collect_full();
    size_t base = east_gc_tracked_count();

    /* Pure-typed structs never enter the tracked set. */
    EastType *row = pure_row_type();
    const char *names[2] = {"a", "b"};
    enum { N = 1000 };
    EastValue **rows = malloc(N * sizeof(EastValue *));
    CHECK(rows != NULL, "allocation for the rows");
    if (!rows) return;
    for (int i = 0; i < N; i++) {
        EastValue *a = east_string("x");
        EastValue *b = east_float(1.0);
        EastValue *vals[2] = {a, b};
        rows[i] = east_struct_new(names, vals, 2, row);
        east_value_release(a);
        east_value_release(b);
    }
    CHECK(east_gc_tracked_count() == base, "pure-typed structs never enter the tracked set");
    CHECK(!east_value_is_tracked(rows[0]), "a pure-typed struct is untracked");

    /* A pure-typed variant wrapping an untracked payload is untracked. */
    EastType *opt_names_type;
    {
        const char *cnames[2] = {"none", "some"};
        EastType *ctypes[2] = {&east_null_type, &east_float_type};
        opt_names_type = east_variant_type(cnames, ctypes, 2);
    }
    EastValue *fv = east_float(2.5);
    EastValue *some_v = east_variant_new("some", fv, opt_names_type);
    CHECK(!east_value_is_tracked(some_v), "pure-typed variant with untracked payload is untracked");
    east_value_release(some_v);

    /* A variant whose stamp claims pure but whose payload is tracked keeps
     * its tracking — some builtins stamp a factory-time option type that can
     * belong to another instantiation, so the payload decides. */
    EastValue *iv = east_integer(1);
    EastValue *ref = east_ref_new(iv);
    east_value_release(iv);
    EastValue *lying = east_variant_new("some", ref, opt_names_type);
    CHECK(east_value_is_tracked(lying), "variant with tracked payload stays tracked");
    east_value_release(lying);
    east_value_release(ref);

    /* Conservative cases stay tracked. */
    {
        EastValue *a = east_string("x");
        EastValue *vals[2] = {a, a};
        EastValue *untyped = east_struct_new(names, vals, 2, NULL);
        CHECK(east_value_is_tracked(untyped), "untyped struct stays tracked");
        east_value_release(untyped);
        east_value_release(a);
    }
    {
        const char *rnames[1] = {"r"};
        EastType *rtypes[1] = {east_ref_type(&east_integer_type)};
        EastType *ref_struct_t = east_struct_type(rnames, rtypes, 1);
        EastValue *rv = east_ref_new(NULL);
        EastValue *vals[1] = {rv};
        EastValue *s = east_struct_new(rnames, vals, 1, ref_struct_t);
        CHECK(east_value_is_tracked(s), "ref-bearing struct stays tracked");
        east_value_release(s);
        east_value_release(rv);
    }

    /* Mutable containers stay tracked even when their type is pure: their
     * attach sites are unguarded and several builtins stamp placeholder
     * element types on results. */
    EastValue *arr = east_array_new(row);
    CHECK(east_value_is_tracked(arr), "Array<pure struct> stays tracked");
    east_value_release(arr);
    EastValue *d = east_dict_new(&east_string_type, &east_float_type);
    CHECK(east_value_is_tracked(d), "Dict stays tracked");
    east_value_release(d);
    EastValue *st = east_set_new(&east_integer_type);
    CHECK(east_value_is_tracked(st), "Set stays tracked");
    east_value_release(st);

    for (int i = 0; i < N; i++)
        east_value_release(rows[i]);
    free(rows);
    east_gc_collect_full();
    CHECK(east_gc_tracked_count() == base, "everything released cleanly");
}

/* An actual reference cycle must still be found and freed: cell = Struct{r:
 * Ref} where the ref points back at the struct. Both nodes carry
 * cycle-capable types, so both stay tracked. */
static void test_cycle_still_collected(void)
{
    east_gc_collect_full();
    size_t base = east_gc_tracked_count();

    EastValue *ref = east_ref_new(NULL);
    const char *names[1] = {"r"};
    EastType *types[1] = {east_ref_type(&east_null_type)};
    EastType *cell_t = east_struct_type(names, types, 1);
    EastValue *vals[1] = {ref};
    EastValue *cell = east_struct_new(names, vals, 1, cell_t);
    east_ref_set(ref, cell); /* close the cycle: cell -> ref -> cell */
    CHECK(east_value_is_tracked(cell), "cycle-capable struct is tracked");
    CHECK(east_value_is_tracked(ref), "ref is tracked");

    east_value_release(ref);
    east_value_release(cell); /* externally unreachable, kept alive by the cycle */
    east_gc_collect_full();
    CHECK(east_gc_tracked_count() == base, "the cycle was collected");
}

/* A cycle through a PLACEHOLDER-TYPED array must also be collected. Several
 * higher-order builtins construct results with a placeholder element type
 * (e.g. ArrayGenerate uses Null) and fill them with callback-produced
 * values — the array's stamp lies about its contents, which is exactly why
 * mutable containers are never untracked. */
static void test_lying_typed_array_cycle_collected(void)
{
    east_gc_collect_full();
    size_t base = east_gc_tracked_count();

    EastValue *arr = east_array_new(&east_null_type); /* the ArrayGenerate pattern */
    CHECK(east_value_is_tracked(arr), "placeholder-typed array stays tracked");
    EastValue *ref = east_ref_new(NULL);
    east_array_push(arr, ref); /* arr -> ref, despite the Null stamp */
    east_ref_set(ref, arr);    /* ref -> arr: the cycle is closed */

    east_value_release(ref);
    east_value_release(arr);
    east_gc_collect_full();
    CHECK(east_gc_tracked_count() == base, "the lying-typed cycle was collected");
}

/* Build a large LIVE set of tracked values through the scheduled-collection
 * path, mimicking the compiler's safe point (east_gc_collect after every
 * GC_YOUNG_THRESHOLD net allocations). The number of full passes must follow
 * the geometric growth schedule, not the old fixed interval — for 1M live
 * allocations the fixed interval ran 1,000,000 / (500 × 20) = 100 fulls,
 * each walking the whole (growing) live set. */
static void test_full_collections_paced_on_growth(void)
{
    east_gc_collect_full();

    enum { BATCH = 500, BATCHES = 2000 }; /* 1,000,000 live tracked values */
    EastValue **held = malloc((size_t)BATCH * BATCHES * sizeof(EastValue *));
    CHECK(held != NULL, "allocation for the held set");
    if (!held) return;

    size_t fulls_before = east_gc_full_count();
    size_t n = 0;
    for (int b = 0; b < BATCHES; b++) {
        for (int i = 0; i < BATCH; i++) {
            EastValue *iv = east_integer(i);
            held[n++] = east_ref_new(iv); /* Ref: always tracked */
            east_value_release(iv);
        }
        east_gc_collect(); /* the compiler safe point's scheduled collection */
    }
    size_t fulls = east_gc_full_count() - fulls_before;

    /* Geometric schedule: floor-paced fulls while old <= 4×GC_FULL_MIN_PENDING,
     * then old×1.25 per full — ~14 for 1M (measured). Give slack; the old
     * fixed interval produced 100. */
    CHECK(fulls <= 40, "full collections follow the growth schedule");
    if (fulls > 40) fprintf(stderr, "  fulls = %zu (expected <= 40)\n", fulls);

    for (size_t i = 0; i < n; i++)
        east_value_release(held[i]);
    free(held);
    east_gc_collect_full();
}

/* ----- garbage made while a program runs ----- */

/* Nest = Recursive(self => Array<self>), a value of which can hold itself. */
static EastType *nest_type(void)
{
    EastType *self = east_recursive_type_new();
    east_recursive_type_set(self, east_array_type(self));
    return east_recursive_type_intern(self);
}

/* The most values tracked at any call of the platform function `note`. */
static size_t most_tracked = 0;

static EvalResult note_tracked(EastValue **args, size_t num_args, EastType **input_types,
                               size_t num_input_types, EastType *output_type)
{
    (void)args, (void)num_args, (void)input_types, (void)num_input_types, (void)output_type;
    size_t now = east_gc_tracked_count();
    if (now > most_tracked) most_tracked = now;
    return eval_ok(east_null());
}

/* A block over `n` statements, of the last one's type, which takes over their
 * references. */
static IRNode *block_of(IRNode **stmts, size_t n)
{
    IRNode *node = ir_block(stmts[n - 1]->type, stmts, n);
    for (size_t i = 0; i < n; i++)
        ir_node_release(stmts[i]);
    return node;
}

/* { let a = []; a.pushLast(a); note(); <last> } — a pass that leaves an array
 * holding itself, which nothing else holds once the pass is done. */
static IRNode *littering_pass(IRNode *last)
{
    EastType *nest = nest_type();
    IRNode *empty = ir_new_array(nest->data.recursive.node, NULL, 0);
    IRNode *a[2] = {ir_variable(nest, "a", false, false), ir_variable(nest, "a", false, false)};
    IRNode *stmts[4] = {
        ir_let(&east_null_type, "a", false, false, empty),
        ir_builtin(&east_null_type, "ArrayPushLast", &nest, 1, a, 2),
        ir_platform(&east_null_type, "note", NULL, 0, NULL, 0, false, false),
        last,
    };
    ir_node_release(empty);
    ir_node_release(a[0]);
    ir_node_release(a[1]);
    return block_of(stmts, 4);
}

typedef enum {
    LOOP_WHILE,
    LOOP_ARRAY,
    LOOP_PAGED_ARRAY,
    LOOP_SET,
    LOOP_DICT,
    CALLBACK_MAP,
    CALLBACK_GENERATE,
    CALLBACK_FOLD
} Littering;

static const struct {
    Littering kind;
    const char *what;
} LITTERING[] = {
    {LOOP_WHILE, "a while loop"},
    {LOOP_ARRAY, "a loop over an Array"},
    {LOOP_PAGED_ARRAY, "a loop over an Array read lazily"},
    {LOOP_SET, "a loop over a Set"},
    {LOOP_DICT, "a loop over a Dict"},
    {CALLBACK_MAP, "ArrayMap's callback"},
    {CALLBACK_GENERATE, "ArrayGenerate's callback"},
    {CALLBACK_FOLD, "ArrayFold's callback"},
};

static IRNode *integer_node(int64_t n)
{
    EastValue *v = east_integer(n);
    IRNode *node = ir_value(&east_integer_type, v);
    east_value_release(v);
    return node;
}

/* let i = 0; while (i < n) { i = i + 1; <a littering pass ending in continue> } */
static IRNode *littering_while(int64_t n)
{
    EastType *int_t = &east_integer_type;
    IRNode *zero = integer_node(0);
    IRNode *less[2] = {ir_variable(int_t, "i", true, false), integer_node(n)};
    IRNode *cond = ir_builtin(&east_boolean_type, "Less", &int_t, 1, less, 2);
    IRNode *add[2] = {ir_variable(int_t, "i", true, false), integer_node(1)};
    IRNode *next = ir_builtin(int_t, "IntegerAdd", NULL, 0, add, 2);
    IRNode *pass[2] = {ir_assign(&east_null_type, "i", next), littering_pass(ir_continue(NULL))};
    IRNode *body = block_of(pass, 2);
    IRNode *stmts[2] = {
        ir_let(&east_null_type, "i", true, false, zero),
        ir_while(&east_null_type, cond, body, NULL),
    };
    IRNode *used[] = {zero, less[0], less[1], cond, add[0], add[1], next, body};
    for (size_t k = 0; k < sizeof(used) / sizeof(used[0]); k++)
        ir_node_release(used[k]);
    return block_of(stmts, 2);
}

/* A builtin over `xs` that calls back a littering function giving 0. */
static IRNode *littering_callback(Littering kind, IRNode *xs, int64_t n)
{
    EastType *int_t = &east_integer_type;
    EastType *two[2] = {int_t, int_t}, *three[3] = {int_t, int_t, int_t};
    IRVariable params[3] = {{0}};
    params[0].name = "x";
    params[1].name = "i";
    params[2].name = "j";
    size_t np = kind == CALLBACK_FOLD ? 3 : kind == CALLBACK_MAP ? 2 : 1;
    EastType *fn_t = east_function_type(np == 3 ? three : two, np, int_t);
    IRNode *body = littering_pass(integer_node(0));
    IRNode *fn = ir_function(fn_t, NULL, 0, params, np, body);
    IRNode *count = integer_node(kind == CALLBACK_GENERATE ? n : 0);
    IRNode *map[2] = {xs, fn}, *generate[2] = {count, fn}, *fold[3] = {xs, count, fn};
    EastType *ints = east_array_type(int_t);
    IRNode *node = kind == CALLBACK_MAP ? ir_builtin(ints, "ArrayMap", two, 2, map, 2)
                   : kind == CALLBACK_GENERATE
                       ? ir_builtin(ints, "ArrayGenerate", two, 1, generate, 2)
                       : ir_builtin(int_t, "ArrayFold", two, 2, fold, 3);
    ir_node_release(body);
    ir_node_release(fn);
    ir_node_release(count);
    return node;
}

/* `n` elements, as the collection a kind of loop walks. */
static EastValue *littered_input(Littering kind, int n, EastType **type)
{
    EastType *int_t = &east_integer_type;
    *type = kind == LOOP_SET    ? east_set_type(int_t)
            : kind == LOOP_DICT ? east_dict_type(int_t, int_t)
                                : east_array_type(int_t);
    EastValue *xs = kind == LOOP_SET    ? east_set_new(int_t)
                    : kind == LOOP_DICT ? east_dict_new(int_t, int_t)
                                        : east_array_new(int_t);
    for (int i = 0; i < n; i++) {
        EastValue *x = east_integer(i);
        if (kind == LOOP_SET)
            east_set_insert(xs, x);
        else if (kind == LOOP_DICT)
            east_dict_set(xs, x, x);
        else
            east_array_push(xs, x);
        east_value_release(x);
    }
    return xs;
}

static void test_garbage_is_collected_while_running(void)
{
    enum { PASSES = 20000 };
    for (size_t k = 0; k < sizeof(LITTERING) / sizeof(LITTERING[0]); k++) {
        Littering kind = LITTERING[k].kind;
        EastType *xs_t;
        EastValue *xs = littered_input(kind, PASSES, &xs_t);
        ByteBuffer *paged = NULL;
        if (kind == LOOP_PAGED_ARRAY) {
            paged = east_beast2_encode_paged(xs, xs_t, EAST_BEAST2_CODEC_NONE);
            east_value_release(xs);
            xs = paged ? east_beast2_open_paged_view(paged->data, paged->len, xs_t, true) : NULL;
            CHECK(xs != NULL, "the lazily read Array opens");
            if (!xs) return;
        }

        IRNode *var = ir_variable(xs_t, "xs", false, false);
        IRNode *body;
        if (kind == LOOP_WHILE) {
            body = littering_while(PASSES);
        } else if (kind >= CALLBACK_MAP) {
            body = littering_callback(kind, var, PASSES);
        } else {
            IRNode *pass = littering_pass(ir_continue(NULL));
            body = kind == LOOP_SET    ? ir_for_set(&east_null_type, "x", var, pass, NULL)
                   : kind == LOOP_DICT ? ir_for_dict(&east_null_type, "x", "v", var, pass, NULL)
                                       : ir_for_array(&east_null_type, "x", NULL, var, pass, NULL);
            ir_node_release(pass);
        }
        ir_node_release(var);
        IRVariable param = {0};
        param.name = "xs";
        IRNode *program =
            ir_function(east_function_type(&xs_t, 1, body->type), NULL, 0, &param, 1, body);
        ir_node_release(body);
        ir_resolve_scopes(program);

        BuiltinRegistry *builtins = builtin_registry_new();
        east_register_all_builtins(builtins);
        PlatformRegistry *platform = platform_registry_new();
        platform_registry_add(platform, "note", note_tracked, false);
        char *error = NULL;
        EastCompiledFn *fn = east_compile_fn(program, platform, builtins, &error);
        CHECK(fn != NULL, error ? error : "the littering program compiles");
        free(error);
        if (fn) {
            east_gc_collect_full();
            size_t before = east_gc_tracked_count();
            most_tracked = before;
            EvalResult r = east_call(fn, &xs, 1);
            CHECK(r.status == EVAL_OK, r.error_message ? r.error_message : "the program runs");
            if (r.value) east_value_release(r.value);
            eval_result_free(&r);
            /* A pass leaves one value; a young collection runs by the time
             * GC_YOUNG_THRESHOLD of them have piled up. */
            size_t piled = most_tracked - before;
            CHECK(piled <= 4 * GC_YOUNG_THRESHOLD, LITTERING[k].what);
            if (piled > 4 * GC_YOUNG_THRESHOLD)
                fprintf(stderr, "  %zu values tracked at once over %d passes\n", piled, PASSES);
            east_gc_collect_full();
            CHECK(east_gc_tracked_count() == before, "nothing of the run is left");
            east_compiled_fn_free(fn);
        }
        platform_registry_release(platform);
        builtin_registry_free(builtins);
        ir_node_release(program);
        east_value_release(xs);
        if (paged) byte_buffer_free(paged);
    }
}

int main(void)
{
    test_can_cycle_classification();
    test_pure_data_is_untracked();
    test_cycle_still_collected();
    test_lying_typed_array_cycle_collected();
    test_full_collections_paced_on_growth();
    test_garbage_is_collected_while_running();

    east_gc_collect_full();
    east_type_registry_clear();

    if (failures) {
        fprintf(stderr, "%d failure(s)\n", failures);
        return 1;
    }
    printf("gc_pacing: all cases passed\n");
    return 0;
}
