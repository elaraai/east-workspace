/*
 * Type descriptors for East's homoiconic type system.
 *
 * Defines EastTypeType, LiteralValueType, and IRType as East types,
 * plus conversion functions from decoded variant values back to
 * native C EastType* and IRNode*.
 *
 * Mirrors type_of_type.ts / type_of_type.py in the reference implementations.
 */

#include "east/type_of_type.h"
#include "east/types.h"
#include "east/values.h"
#include "east/ir.h"
#include "east/builtins.h"
#include "east/checked.h"
#include "east/compiler.h" /* east_stack_exhausted */

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* ----- Field index constants -----
 *
 * Beast2 encodes struct fields positionally in declaration order.
 * Using index-based access avoids strcmp overhead in hot decode paths.
 */

/* Common IR struct fields */
#define IR_TYPE 0   /* EastTypeType */
#define IR_LOC_ID 1 /* Integer (source map index) */

/* IRLabel struct: { name, loc_id } */
#define LABEL_NAME 0

/* Struct/Variant field entry in EastTypeType: { name, type } */
#define FE_NAME 0
#define FE_TYPE 1

/* Dict payload in EastTypeType / key-value entries: { key, value } */
#define KV_KEY 0
#define KV_VALUE 1

/* Struct field entry in IR: { name, value } */
#define SF_NAME 0
#define SF_VALUE 1

/* IfElse branch: { predicate, body } */
#define IF_PRED 0
#define IF_BODY 1

/* Match case: { case, variable, body } */
#define MC_CASE 0
#define MC_VAR 1
#define MC_BODY 2

/* Function payload in EastTypeType: { inputs, output } */
#define FN_INPUTS 0
#define FN_OUTPUT 1

/* Variable struct: { type, loc_id, name, mutable, captured } */
#define VAR_NAME 2
#define VAR_MUTABLE 3
#define VAR_CAPTURED 4

/* ================================================================== */
/*  Global type descriptors                                            */
/* ================================================================== */

EastType *east_type_type = NULL;
EastType *east_literal_value_type = NULL;
EastType *east_ir_type = NULL;
EastType *east_ir_type_with_refs = NULL;

void east_type_of_type_free(void)
{
    if (east_type_type) {
        east_type_release(east_type_type);
        east_type_type = NULL;
    }
    if (east_literal_value_type) {
        east_type_release(east_literal_value_type);
        east_literal_value_type = NULL;
    }
    if (east_ir_type) {
        east_type_release(east_ir_type);
        east_ir_type = NULL;
    }
    if (east_ir_type_with_refs) {
        east_type_release(east_ir_type_with_refs);
        east_ir_type_with_refs = NULL;
    }
}

/* ================================================================== */
/*  Helper: build struct type with sorted fields                       */
/* ================================================================== */

static EastType *make_struct2(const char *n1, EastType *t1, const char *n2, EastType *t2)
{
    const char *names[] = {n1, n2};
    EastType *types[] = {t1, t2};
    return east_struct_type(names, types, 2);
}

static EastType *make_struct3(const char *n1, EastType *t1, const char *n2, EastType *t2,
                              const char *n3, EastType *t3)
{
    const char *names[] = {n1, n2, n3};
    EastType *types[] = {t1, t2, t3};
    return east_struct_type(names, types, 3);
}

/* ================================================================== */
/*  transform_type_tree: clone a type tree with substitutions          */
/* ================================================================== */

/* NULL when memory cannot be had: every constructor it calls returns NULL for
 * a NULL child, so the failure carries up to the root. Types are immortal, so
 * nothing is released. */
static EastType *transform_type_tree(EastType *type, EastType *from, EastType *to,
                                     EastType *rec_from, EastType *rec_to)
{
    if (!type) return NULL;
    if (type == from) return to;
    if (rec_from && type == rec_from) return rec_to;

    switch (type->kind) {
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT: {
        bool is_struct = type->kind == EAST_TYPE_STRUCT;
        size_t n = is_struct ? type->data.struct_.num_fields : type->data.variant.num_cases;
        EastTypeField *fields = is_struct ? type->data.struct_.fields : type->data.variant.cases;
        const char **names = east_alloc_array(n, sizeof(char *));
        EastType **types = east_alloc_array(n, sizeof(EastType *));
        bool ok = names && types;
        for (size_t i = 0; ok && i < n; i++) {
            names[i] = fields[i].name;
            types[i] = transform_type_tree(fields[i].type, from, to, rec_from, rec_to);
            ok = types[i] != NULL;
        }
        EastType *result = !ok         ? NULL
                           : is_struct ? east_struct_type(names, types, n)
                                       : east_variant_type(names, types, n);
        free(names);
        free(types);
        return result;
    }
    case EAST_TYPE_ARRAY:
        return east_array_type(transform_type_tree(type->data.element, from, to, rec_from, rec_to));
    case EAST_TYPE_RECURSIVE: {
        EastType *new_rec = east_recursive_type_new();
        if (!new_rec) return NULL;
        EastType *new_node =
            transform_type_tree(type->data.recursive.node, from, to, type, new_rec);
        if (!new_node) return NULL;
        /* east_recursive_type_set does not retain new_node (the wrapper and
         * its node are arena-immortal and hold each other). */
        east_recursive_type_set(new_rec, new_node);
        return new_rec;
    }
    default:
        return type;
    }
}

/* ================================================================== */
/*  east_type_of_type_init                                             */
/* ================================================================== */

void east_type_of_type_init(void)
{
    if (east_type_type != NULL) return; /* already initialized */

    /* Built into locals and published together at the end, and only when
     * every one was made: a constructor returns NULL when memory cannot be
     * had (and for a NULL child, so a failure carries up to each root), and
     * a half-published set would read as initialized. A failed attempt is
     * tried again by the next caller. */
    EastType *literal_value_type = NULL;
    EastType *type_type = NULL;
    EastType *ir_type = NULL;
    EastType *ir_type_with_refs = NULL;

    /* ============================================================== */
    /*  LiteralValueType                                               */
    /*  VariantType({ Null, Boolean, Integer, Float, String,           */
    /*                DateTime, Blob })                                 */
    /* ============================================================== */
    {
        /* Case order must match TypeScript declaration order exactly,
         * because beast2 encodes variant case indices numerically. */
        const char *names[] = {"Null", "Boolean", "Integer", "Float", "String", "DateTime", "Blob"};
        EastType *types[] = {&east_null_type,  &east_boolean_type, &east_integer_type,
                             &east_float_type, &east_string_type,  &east_datetime_type,
                             &east_blob_type};
        literal_value_type = east_variant_type(names, types, 7);
        if (!literal_value_type) return;
    }

    /* ============================================================== */
    /*  EastTypeType                                                    */
    /*  RecursiveType(self => VariantType({ ... 19 cases ... }))       */
    /* ============================================================== */
    {
        EastType *rec = east_recursive_type_new();
        if (!rec) return;

        /* Build helper types using self-reference */
        EastType *dict_payload = make_struct2("key", rec, "value", rec);
        EastType *field_struct = make_struct2("name", &east_string_type, "type", rec);
        EastType *field_array = east_array_type(field_struct);
        EastType *rec_arr = east_array_type(rec);
        EastType *func_struct = make_struct2("inputs", rec_arr, "output", rec);

        /* Recursive -> VariantType({ref: IntegerType, wrapper: StructType({id: IntegerType, inner:
         * self})}) */
        EastType *rec_wrapper_struct = make_struct2("id", &east_integer_type, "inner", rec);
        const char *rec_case_names[] = {"ref", "wrapper"};
        EastType *rec_case_types[] = {&east_integer_type, rec_wrapper_struct};
        EastType *rec_variant = east_variant_type(rec_case_names, rec_case_types, 2);

        /* Case order must match TypeScript declaration order exactly,
         * because beast2 encodes variant case indices numerically. */
        const char *names[] = {"Never",    "Null",          "Boolean", "Integer", "Float",
                               "String",   "DateTime",      "Blob",    "Ref",     "Array",
                               "Set",      "Dict",          "Struct",  "Variant", "Recursive",
                               "Function", "AsyncFunction", "Vector",  "Matrix"};
        EastType *types[] = {
            &east_null_type, /* Never -> Null */
            &east_null_type, /* Null -> Null */
            &east_null_type, /* Boolean -> Null */
            &east_null_type, /* Integer -> Null */
            &east_null_type, /* Float -> Null */
            &east_null_type, /* String -> Null */
            &east_null_type, /* DateTime -> Null */
            &east_null_type, /* Blob -> Null */
            rec,             /* Ref -> self (inner type) */
            rec,             /* Array -> self (element type) */
            rec,             /* Set -> self (element type) */
            dict_payload,    /* Dict -> {key: self, value: self} */
            field_array,     /* Struct -> [{name: String, type: self}] */
            field_array,     /* Variant -> [{name: String, type: self}] */
            rec_variant, /* Recursive -> Variant({ref: Integer, wrapper: Struct({id: Integer, inner:
                            self})}) */
            func_struct, /* Function -> {inputs: [self], output: self} */
            func_struct, /* AsyncFunction -> {inputs: [self], output: self} */
            rec,         /* Vector -> self (element type) */
            rec,         /* Matrix -> self (element type) */
        };

        EastType *inner = east_variant_type(names, types, 19);
        if (!inner) return;
        east_recursive_type_set(rec, inner);
        type_type = rec;

        /* Release temporaries (rec holds refs via inner) */
        east_type_release(dict_payload);
        east_type_release(field_struct);
        east_type_release(field_array);
        east_type_release(func_struct);
        east_type_release(rec_arr);
        /* NOTE: inner is owned by recursive wrapper rec (not retained
         * to avoid cycles), so we must NOT release it here. */
    }

    /* ============================================================== */
    /*  IRType                                                          */
    /*  RecursiveType(self => VariantType({ ... 34 cases ... }))       */
    /* ============================================================== */
    {
        EastType *ir = east_recursive_type_new();
        if (!ir) return;
        EastType *tt = type_type;
        EastType *lv = literal_value_type;

        /* Shared sub-types.
         * Field order must match TypeScript declaration order exactly,
         * because beast2 encodes struct fields positionally. */

        EastType *ir_arr = east_array_type(ir);
        EastType *tt_arr = east_array_type(tt);

        /* IRLabelType: { name, loc_id } */
        EastType *ir_label = make_struct2("name", &east_string_type, "loc_id", &east_integer_type);

        /* Dict entry: { key, value } */
        EastType *kv_struct = make_struct2("key", ir, "value", ir);
        EastType *kv_arr = east_array_type(kv_struct);

        /* Struct field: { name, value } */
        EastType *sf_struct = make_struct2("name", &east_string_type, "value", ir);
        EastType *sf_arr = east_array_type(sf_struct);

        /* IfElse branch: { predicate, body } */
        EastType *if_branch = make_struct2("predicate", ir, "body", ir);
        EastType *if_arr = east_array_type(if_branch);

        /* Match case: { case, variable, body } */
        EastType *match_case = make_struct3("case", &east_string_type, "variable", ir, "body", ir);
        EastType *match_arr = east_array_type(match_case);

/* Now build each IR case struct.
 * All cases have: type (EastTypeType), location ([Location])
 * plus case-specific fields.
 *
 * Helper for building struct types with 4+ fields. */
#define S4(n1, t1, n2, t2, n3, t3, n4, t4)                                                         \
    east_struct_type((const char *[]){n1, n2, n3, n4}, (EastType *[]){t1, t2, t3, t4}, 4)
#define S5(n1, t1, n2, t2, n3, t3, n4, t4, n5, t5)                                                 \
    east_struct_type((const char *[]){n1, n2, n3, n4, n5}, (EastType *[]){t1, t2, t3, t4, t5}, 5)
#define S6(n1, t1, n2, t2, n3, t3, n4, t4, n5, t5, n6, t6)                                         \
    east_struct_type((const char *[]){n1, n2, n3, n4, n5, n6},                                     \
                     (EastType *[]){t1, t2, t3, t4, t5, t6}, 6)
#define S7(n1, t1, n2, t2, n3, t3, n4, t4, n5, t5, n6, t6, n7, t7)                                 \
    east_struct_type((const char *[]){n1, n2, n3, n4, n5, n6, n7},                                 \
                     (EastType *[]){t1, t2, t3, t4, t5, t6, t7}, 7)

        /* All field orderings must match TypeScript declaration order exactly.
         * v4: location → loc_id (Integer, index into source map). */
        EastType *li = &east_integer_type; /* loc_id type shorthand */
        EastType *c_error = make_struct3("type", tt, "loc_id", li, "message", ir);
        EastType *c_try_catch = S7("type", tt, "loc_id", li, "try_body", ir, "catch_body", ir,
                                   "message", ir, "stack", ir, "finally_body", ir);
        EastType *c_value = make_struct3("type", tt, "loc_id", li, "value", lv);
        EastType *c_variable = S5("type", tt, "loc_id", li, "name", &east_string_type, "mutable",
                                  &east_boolean_type, "captured", &east_boolean_type);
        EastType *c_let = S4("type", tt, "loc_id", li, "variable", ir, "value", ir);
        EastType *c_assign = S4("type", tt, "loc_id", li, "variable", ir, "value", ir);
        EastType *c_as = make_struct3("type", tt, "loc_id", li, "value", ir);
        EastType *c_function =
            S5("type", tt, "loc_id", li, "captures", ir_arr, "parameters", ir_arr, "body", ir);
        EastType *c_async_fn = c_function;
        east_type_retain(c_async_fn);
        EastType *c_call = S4("type", tt, "loc_id", li, "function", ir, "arguments", ir_arr);
        EastType *c_call_async = c_call;
        east_type_retain(c_call_async);
        EastType *c_new_ref = make_struct3("type", tt, "loc_id", li, "value", ir);
        EastType *c_new_array = make_struct3("type", tt, "loc_id", li, "values", ir_arr);
        EastType *c_new_set = make_struct3("type", tt, "loc_id", li, "values", ir_arr);
        EastType *c_new_dict = make_struct3("type", tt, "loc_id", li, "values", kv_arr);
        EastType *c_new_vector = make_struct3("type", tt, "loc_id", li, "values", ir_arr);
        EastType *c_new_matrix = S5("type", tt, "loc_id", li, "values", ir_arr, "rows",
                                    &east_integer_type, "cols", &east_integer_type);
        EastType *c_struct = make_struct3("type", tt, "loc_id", li, "fields", sf_arr);
        EastType *c_get_field =
            S4("type", tt, "loc_id", li, "field", &east_string_type, "struct", ir);
        EastType *c_variant = S4("type", tt, "loc_id", li, "case", &east_string_type, "value", ir);
        EastType *c_block = make_struct3("type", tt, "loc_id", li, "statements", ir_arr);
        EastType *c_if_else = S4("type", tt, "loc_id", li, "ifs", if_arr, "else_body", ir);
        EastType *c_match = S4("type", tt, "loc_id", li, "variant", ir, "cases", match_arr);
        EastType *c_unwrap = make_struct3("type", tt, "loc_id", li, "value", ir);
        EastType *c_wrap = make_struct3("type", tt, "loc_id", li, "value", ir);
        EastType *c_while =
            S5("type", tt, "loc_id", li, "predicate", ir, "label", ir_label, "body", ir);
        EastType *c_for_array = S7("type", tt, "loc_id", li, "array", ir, "label", ir_label, "key",
                                   ir, "value", ir, "body", ir);
        EastType *c_for_set =
            S6("type", tt, "loc_id", li, "set", ir, "label", ir_label, "key", ir, "body", ir);
        EastType *c_for_dict = S7("type", tt, "loc_id", li, "dict", ir, "label", ir_label, "key",
                                  ir, "value", ir, "body", ir);
        EastType *c_return = make_struct3("type", tt, "loc_id", li, "value", ir);
        EastType *c_continue = make_struct3("type", tt, "loc_id", li, "label", ir_label);
        EastType *c_break = make_struct3("type", tt, "loc_id", li, "label", ir_label);
        EastType *c_builtin = S5("type", tt, "loc_id", li, "builtin", &east_string_type,
                                 "type_parameters", tt_arr, "arguments", ir_arr);
        EastType *c_platform =
            S7("type", tt, "loc_id", li, "name", &east_string_type, "type_parameters", tt_arr,
               "arguments", ir_arr, "async", &east_boolean_type, "optional", &east_boolean_type);

        /* Case order must match TypeScript declaration order exactly,
         * because beast2 encodes variant case indices numerically. */
        const char *ir_names[] = {
            "Error",     "TryCatch",  "Value",    "Variable",        "Let",
            "Assign",    "As",        "Function", "AsyncFunction",   "Call",
            "CallAsync", "NewRef",    "NewArray", "NewSet",          "NewDict",
            "NewVector", "NewMatrix", "Struct",   "GetField",        "Variant",
            "Block",     "IfElse",    "Match",    "UnwrapRecursive", "WrapRecursive",
            "While",     "ForArray",  "ForSet",   "ForDict",         "Return",
            "Continue",  "Break",     "Builtin",  "Platform"};
        EastType *ir_types[] = {c_error,      c_try_catch,  c_value,     c_variable,  c_let,
                                c_assign,     c_as,         c_function,  c_async_fn,  c_call,
                                c_call_async, c_new_ref,    c_new_array, c_new_set,   c_new_dict,
                                c_new_vector, c_new_matrix, c_struct,    c_get_field, c_variant,
                                c_block,      c_if_else,    c_match,     c_unwrap,    c_wrap,
                                c_while,      c_for_array,  c_for_set,   c_for_dict,  c_return,
                                c_continue,   c_break,      c_builtin,   c_platform};

        EastType *ir_inner = east_variant_type(ir_names, ir_types, 34);
        if (!ir_inner) return;
        east_recursive_type_set(ir, ir_inner);
        ir_type = ir;

#undef S4
#undef S5
#undef S6
#undef S7

        /* Release shared sub-types */
        east_type_release(ir_arr);
        east_type_release(tt_arr);
        east_type_release(ir_label);
        east_type_release(kv_struct);
        east_type_release(kv_arr);
        east_type_release(sf_struct);
        east_type_release(sf_arr);
        east_type_release(if_branch);
        east_type_release(if_arr);
        east_type_release(match_case);
        east_type_release(match_arr);
        /* NOTE: ir_inner is owned by the recursive wrapper ir.
         * east_recursive_type_set does NOT retain to avoid cycles,
         * so we must NOT release it here either. */

        /* Release case structs */
        east_type_release(c_as);
        east_type_release(c_assign);
        east_type_release(c_async_fn);
        east_type_release(c_block);
        east_type_release(c_break);
        east_type_release(c_builtin);
        east_type_release(c_call);
        east_type_release(c_call_async);
        east_type_release(c_continue);
        east_type_release(c_error);
        east_type_release(c_for_array);
        east_type_release(c_for_dict);
        east_type_release(c_for_set);
        east_type_release(c_function);
        east_type_release(c_get_field);
        east_type_release(c_if_else);
        east_type_release(c_let);
        east_type_release(c_match);
        east_type_release(c_new_array);
        east_type_release(c_new_dict);
        east_type_release(c_new_matrix);
        east_type_release(c_new_ref);
        east_type_release(c_new_set);
        east_type_release(c_new_vector);
        east_type_release(c_platform);
        east_type_release(c_return);
        east_type_release(c_struct);
        east_type_release(c_try_catch);
        east_type_release(c_unwrap);
        east_type_release(c_value);
        east_type_release(c_variable);
        east_type_release(c_variant);
        /* Build IRTypeWithTableRefs BEFORE releasing intermediates,
         * since transform_type_tree walks the inner type tree. */
        ir_type_with_refs = transform_type_tree(ir_type, type_type, &east_integer_type, NULL, NULL);

        east_type_release(c_while);
        east_type_release(c_wrap);
        if (!ir_type_with_refs) return;
    }

    east_literal_value_type = literal_value_type;
    east_ir_type = ir_type;
    east_ir_type_with_refs = ir_type_with_refs;
    /* Last: it is what says the set is initialized. */
    east_type_type = type_type;
}

/* ================================================================== */
/*  east_type_from_value_ctx                                           */
/*                                                                     */
/*  Internal helper: converts a decoded EastTypeType variant value to  */
/*  EastType*. Recursive types arrive as a Recursive(wrapper({id,      */
/*  inner})) registration plus Recursive(ref(id)) back-references,     */
/*  resolved through ctx->ids.                                          */
/* ================================================================== */

/* A Recursive wrapper met while converting, under the id the value gives it. */
typedef struct {
    int64_t id;
    EastType *wrapper;
} RecBinding;

/* The arrays of a type value — a Struct's fields, a Variant's cases, a
 * Function's inputs — are the parts a beast2 blob can alias: one array met at
 * several places in the value, or met again inside itself. Each is converted
 * once and what it stood for kept, so a value whose parts are shared converts
 * in work linear in its parts. One met again while it is still being
 * converted holds itself, which no type does — a type that refers to itself is
 * a Recursive wrapper and refs to its id — and is refused, as TypeScript's
 * conversion, which recurses until its stack runs out, refuses it. */
typedef enum { PART_FIELDS, PART_CASES, PART_INPUTS } PartRole;

typedef struct {
    const EastValue *array;
    PartRole role;
    bool done;         /* false while the array is being converted */
    EastType *type;    /* fields, cases: the Struct or Variant type they make */
    EastType **inputs; /* inputs: the input types, `count` of them (owned) */
    size_t count;
} TypePart;

/* The parts a conversion keeps in its own context before it needs memory for
 * them, looked up one by one; past these they move to the heap and are looked
 * up by a hash of the array's address. */
#define TYPE_PARTS_INLINE 8

/* One conversion of a type value. Recursive types are resolved through the
 * wrapper({id, inner}) / ref(id) form: every wrapper is registered under its
 * id as it is met, and a ref names the last one registered with its id, as
 * TypeScript's fromEastTypeValue resolves one. */
typedef struct {
    RecBinding *ids;
    size_t ids_len, ids_cap;
    TypePart *parts; /* `local` until it outgrows it */
    size_t parts_len, parts_cap;
    size_t *index; /* (array, role) -> part + 1, 0 for an empty slot; NULL while
                      the parts are few enough to search one by one */
    size_t index_mask;
    TypePart local[TYPE_PARTS_INLINE];
} RecCtx;

/* Why a type value converts to no type, posted through east_builtin_error. */
#define TYPE_VALUE_HOLDS_ITSELF                                                                    \
    "the type value holds itself: one of its arrays is inside that same array, which no type "     \
    "spells (a type that refers to itself is a Recursive wrapper and refs to its id)"
#define TYPE_VALUE_TOO_DEEP "the type value is nested too deeply"
#define TYPE_VALUE_NO_TYPE                                                                         \
    "the recursive type stands for no type: its wrapper's inner type comes back round to a "       \
    "wrapper"
#define TYPE_VALUE_NO_MEMORY "out of memory converting a type value"

static void rec_ctx_init(RecCtx *ctx)
{
    ctx->ids = NULL;
    ctx->ids_len = ctx->ids_cap = 0;
    ctx->parts = ctx->local;
    ctx->parts_len = 0;
    ctx->parts_cap = TYPE_PARTS_INLINE;
    ctx->index = NULL;
    ctx->index_mask = 0;
}

static void rec_ctx_free(RecCtx *ctx)
{
    for (size_t i = 0; i < ctx->parts_len; i++)
        free(ctx->parts[i].inputs);
    if (ctx->parts != ctx->local) free(ctx->parts);
    free(ctx->index);
    free(ctx->ids);
}

/* Posts why the type value is refused; NULL, for the caller to return. */
static EastType *type_value_refused(const char *why)
{
    east_builtin_error(why);
    return NULL;
}

static size_t part_hash(const EastValue *array, PartRole role)
{
    uint64_t x = (uint64_t)(uintptr_t)array ^ (uint64_t)role;
    x ^= x >> 33;
    x *= 0xff51afd7ed558ccdull;
    x ^= x >> 33;
    return (size_t)x;
}

static void part_index_put(size_t *index, size_t mask, const TypePart *part, size_t at)
{
    size_t i = part_hash(part->array, part->role) & mask;
    while (index[i])
        i = (i + 1) & mask;
    index[i] = at + 1;
}

/* Where (array, role) is among the parts met, or SIZE_MAX. */
static size_t part_find(const RecCtx *ctx, const EastValue *array, PartRole role)
{
    if (!ctx->index) {
        for (size_t i = 0; i < ctx->parts_len; i++)
            if (ctx->parts[i].array == array && ctx->parts[i].role == role) return i;
        return SIZE_MAX;
    }
    for (size_t i = part_hash(array, role) & ctx->index_mask; ctx->index[i];
         i = (i + 1) & ctx->index_mask) {
        size_t at = ctx->index[i] - 1;
        if (ctx->parts[at].array == array && ctx->parts[at].role == role) return at;
    }
    return SIZE_MAX;
}

/* A new part for (array, role), being converted: where it is, or SIZE_MAX
 * when memory cannot be had, with the parts as they were. Parts are named by
 * where they are, never by address: the array moves as it grows. */
static size_t part_begin(RecCtx *ctx, const EastValue *array, PartRole role)
{
    size_t at = ctx->parts_len;
    if (at == ctx->parts_cap) {
        if (ctx->parts == ctx->local) {
            TypePart *heap = east_alloc_array(at * 2, sizeof(TypePart));
            if (!heap) return SIZE_MAX;
            memcpy(heap, ctx->local, at * sizeof(TypePart));
            ctx->parts = heap;
            ctx->parts_cap = at * 2;
        } else {
            void *grown = ctx->parts;
            size_t cap = ctx->parts_cap;
            if (!east_grow(&grown, &cap, at + 1, sizeof(TypePart))) return SIZE_MAX;
            ctx->parts = grown;
            ctx->parts_cap = cap;
        }
    }
    /* Past the inline parts, an index at most half full: rebuilt at twice the
     * slots whenever the parts would fill more. */
    if (at + 1 > TYPE_PARTS_INLINE && (!ctx->index || (at + 1) * 2 > ctx->index_mask + 1)) {
        size_t slots = ctx->index ? ctx->index_mask + 1 : 4 * TYPE_PARTS_INLINE;
        while (slots < (at + 1) * 2)
            if (!east_size_mul(slots, 2, &slots)) return SIZE_MAX;
        size_t *index = east_calloc_array(slots, sizeof(size_t));
        if (!index) return SIZE_MAX;
        for (size_t i = 0; i < at; i++)
            part_index_put(index, slots - 1, &ctx->parts[i], i);
        free(ctx->index);
        ctx->index = index;
        ctx->index_mask = slots - 1;
    }
    ctx->parts[at] = (TypePart){.array = array, .role = role, .done = false};
    ctx->parts_len = at + 1;
    if (ctx->index) part_index_put(ctx->index, ctx->index_mask, &ctx->parts[at], at);
    return at;
}

/* EastTypeType case indices (alphabetical — east_variant_type sorts cases) */
enum {
    TT_ARRAY = 0,
    TT_ASYNC_FUNCTION = 1,
    TT_BLOB = 2,
    TT_BOOLEAN = 3,
    TT_DATETIME = 4,
    TT_DICT = 5,
    TT_FLOAT = 6,
    TT_FUNCTION = 7,
    TT_INTEGER = 8,
    TT_MATRIX = 9,
    TT_NEVER = 10,
    TT_NULL = 11,
    TT_RECURSIVE = 12,
    TT_REF = 13,
    TT_SET = 14,
    TT_STRING = 15,
    TT_STRUCT = 16,
    TT_VARIANT = 17,
    TT_VECTOR = 18
};

/* IRType case indices (alphabetical — east_variant_type sorts cases) */
enum {
    IR_As = 0,
    IR_Assign = 1,
    IR_AsyncFunction = 2,
    IR_Block = 3,
    IR_Break = 4,
    IR_Builtin = 5,
    IR_Call = 6,
    IR_CallAsync = 7,
    IR_Continue = 8,
    IR_Error = 9,
    IR_ForArray = 10,
    IR_ForDict = 11,
    IR_ForSet = 12,
    IR_Function = 13,
    IR_GetField = 14,
    IR_IfElse = 15,
    IR_Let = 16,
    IR_Match = 17,
    IR_NewArray = 18,
    IR_NewDict = 19,
    IR_NewMatrix = 20,
    IR_NewRef = 21,
    IR_NewSet = 22,
    IR_NewVector = 23,
    IR_Platform = 24,
    IR_Return = 25,
    IR_Struct = 26,
    IR_TryCatch = 27,
    IR_UnwrapRecursive = 28,
    IR_Value = 29,
    IR_Variable = 30,
    IR_Variant = 31,
    IR_While = 32,
    IR_WrapRecursive = 33
};

static EastType *east_type_from_value_ctx(EastValue *v, RecCtx *ctx);

/* A Struct's fields or a Variant's cases — an array of {name, type} — and the
 * type they make, converted once (TypePart). */
static EastType *type_from_fields(EastValue *array, PartRole role, RecCtx *ctx)
{
    if (!array || array->kind != EAST_VAL_ARRAY) return NULL;
    size_t at = part_find(ctx, array, role);
    if (at != SIZE_MAX)
        return ctx->parts[at].done ? ctx->parts[at].type
                                   : type_value_refused(TYPE_VALUE_HOLDS_ITSELF);
    at = part_begin(ctx, array, role);
    if (at == SIZE_MAX) return type_value_refused(TYPE_VALUE_NO_MEMORY);

    /* Validate each name is a String and each field type is non-NULL —
     * east_struct_type hashes both and would crash on a NULL/garbage type. */
    size_t n = array->data.array.len;
    const char **names = east_alloc_array(n, sizeof(char *));
    EastType **types = east_alloc_array(n, sizeof(EastType *));
    bool ok = names && types;
    if (!ok) east_builtin_error(TYPE_VALUE_NO_MEMORY);
    for (size_t i = 0; ok && i < n; i++) {
        EastValue *field = array->data.array.items[i];
        EastValue *name_v = east_struct_get_field_idx(field, FE_NAME);
        if (!name_v || name_v->kind != EAST_VAL_STRING) {
            ok = false;
            break;
        }
        names[i] = name_v->data.string.data;
        types[i] = east_type_from_value_ctx(east_struct_get_field_idx(field, FE_TYPE), ctx);
        ok = types[i] != NULL;
    }
    /* The cases as listed must be East's order: east_variant_type sorts
     * them, which would read a type an earlier TypeScript wrote as another
     * (#1574). */
    if (ok && role == PART_CASES && !east_variant_cases_in_order(names, n)) ok = false;
    EastType *t = !ok                   ? NULL
                  : role == PART_FIELDS ? east_struct_type(names, types, n)
                                        : east_variant_type(names, types, n);
    free(names);
    free(types);
    if (t) {
        ctx->parts[at].done = true;
        ctx->parts[at].type = t;
    }
    return t;
}

/* A Function's inputs — an array of types — converted once (TypePart): the
 * types, *count_out of them, owned by the conversion. NULL on a refusal. */
static EastType **type_inputs(EastValue *array, RecCtx *ctx, size_t *count_out)
{
    if (!array || array->kind != EAST_VAL_ARRAY) return NULL;
    size_t at = part_find(ctx, array, PART_INPUTS);
    if (at != SIZE_MAX) {
        if (!ctx->parts[at].done) {
            type_value_refused(TYPE_VALUE_HOLDS_ITSELF);
            return NULL;
        }
        *count_out = ctx->parts[at].count;
        return ctx->parts[at].inputs;
    }
    at = part_begin(ctx, array, PART_INPUTS);
    size_t n = array->data.array.len;
    EastType **inputs = at != SIZE_MAX ? east_alloc_array(n, sizeof(EastType *)) : NULL;
    if (!inputs) {
        type_value_refused(TYPE_VALUE_NO_MEMORY);
        return NULL;
    }
    for (size_t i = 0; i < n; i++) {
        inputs[i] = east_type_from_value_ctx(array->data.array.items[i], ctx);
        if (!inputs[i]) {
            free(inputs);
            return NULL;
        }
    }
    ctx->parts[at].done = true;
    ctx->parts[at].inputs = inputs;
    ctx->parts[at].count = n;
    *count_out = n;
    return inputs;
}

/* Types are immortal (types.h), so what this returns is never released: a
 * part converted once is handed to every place it is met. */
static EastType *east_type_from_value_ctx(EastValue *v, RecCtx *ctx)
{
    if (!v || v->kind != EAST_VAL_VARIANT) return NULL;
    /* A value nested past what the thread's stack holds is refused, as a call
     * nested too deeply is (stack_guard.c), rather than overflowing it. */
    if (east_stack_exhausted()) return type_value_refused(TYPE_VALUE_TOO_DEEP);

    size_t ci = v->data.variant.case_idx;
    EastValue *payload = v->data.variant.value;

    /* Primitive types (payload is null) */
    switch (ci) {
    case TT_NEVER:
        return &east_never_type;
    case TT_NULL:
        return &east_null_type;
    case TT_BOOLEAN:
        return &east_boolean_type;
    case TT_INTEGER:
        return &east_integer_type;
    case TT_FLOAT:
        return &east_float_type;
    case TT_STRING:
        return &east_string_type;
    case TT_DATETIME:
        return &east_datetime_type;
    case TT_BLOB:
        return &east_blob_type;
    default:
        break;
    }

    /* Container types with element: payload is the element type (variant).
     * Each constructor returns NULL for a NULL element. */
    if (ci == TT_ARRAY) return east_array_type(east_type_from_value_ctx(payload, ctx));
    if (ci == TT_SET) return east_set_type(east_type_from_value_ctx(payload, ctx));
    if (ci == TT_REF) return east_ref_type(east_type_from_value_ctx(payload, ctx));
    /* A Vector's or Matrix's element is Float, Integer or Boolean, as
     * TypeScript's VectorType and MatrixType take; any other is refused in
     * their words. */
    if (ci == TT_VECTOR || ci == TT_MATRIX) {
        EastTypeKind kind = ci == TT_VECTOR ? EAST_TYPE_VECTOR : EAST_TYPE_MATRIX;
        EastType *elem = east_type_from_value_ctx(payload, ctx);
        if (!elem || !east_tensor_element_type_ok(kind, elem)) return NULL;
        return kind == EAST_TYPE_VECTOR ? east_vector_type(elem) : east_matrix_type(elem);
    }

    /* Dict: payload is struct {key: type, value: type} */
    if (ci == TT_DICT) {
        EastType *key = east_type_from_value_ctx(east_struct_get_field_idx(payload, KV_KEY), ctx);
        if (!key) return NULL;
        EastType *val = east_type_from_value_ctx(east_struct_get_field_idx(payload, KV_VALUE), ctx);
        if (!val) return NULL;
        return east_dict_type(key, val);
    }

    /* Struct / Variant: payload is array of {name: String, type: type} */
    if (ci == TT_STRUCT) return type_from_fields(payload, PART_FIELDS, ctx);
    if (ci == TT_VARIANT) return type_from_fields(payload, PART_CASES, ctx);

    /* Function / AsyncFunction: payload is struct {inputs: [type], output: type} */
    if (ci == TT_FUNCTION || ci == TT_ASYNC_FUNCTION) {
        size_t ni = 0;
        EastType **inputs = type_inputs(east_struct_get_field_idx(payload, FN_INPUTS), ctx, &ni);
        if (!inputs) return NULL;
        EastType *output =
            east_type_from_value_ctx(east_struct_get_field_idx(payload, FN_OUTPUT), ctx);
        if (!output) return NULL;
        return ci == TT_ASYNC_FUNCTION ? east_async_function_type(inputs, ni, output)
                                       : east_function_type(inputs, ni, output);
    }

    /* Recursive(Variant("ref"|"wrapper", ...)):
     * Case indices (alphabetically sorted): ref=0, wrapper=1 */
    if (ci == TT_RECURSIVE) {
        if (payload && payload->kind == EAST_VAL_VARIANT) {
            size_t rc = payload->data.variant.case_idx;
            EastValue *rv = payload->data.variant.value;

            if (rc == 0 && rv && rv->kind == EAST_VAL_INTEGER) {
                /* ref(id): the last wrapper registered with the id */
                int64_t ref_id = rv->data.integer;
                for (size_t i = ctx->ids_len; i-- > 0;) {
                    if (ctx->ids[i].id == ref_id) return ctx->ids[i].wrapper;
                }
                return east_recursive_type_new();
            }

            if (rc == 1 && rv && rv->kind == EAST_VAL_STRUCT && rv->data.struct_.num_fields >= 2) {
                /* wrapper({id, inner}): create recursive type, register, decode inner */
                EastValue *id_v = rv->data.struct_.field_values[0];
                int64_t wid = id_v && id_v->kind == EAST_VAL_INTEGER ? id_v->data.integer : 0;
                EastType *wrapper = east_recursive_type_new();
                void *ids = ctx->ids;
                size_t cap = ctx->ids_cap;
                if (!wrapper || !east_grow(&ids, &cap, ctx->ids_len + 1, sizeof(RecBinding)))
                    return type_value_refused(TYPE_VALUE_NO_MEMORY);
                ctx->ids = ids;
                ctx->ids_cap = cap;
                size_t at = ctx->ids_len++;
                ctx->ids[at] = (RecBinding){.id = wid, .wrapper = wrapper};

                EastType *inner = east_type_from_value_ctx(rv->data.struct_.field_values[1], ctx);
                if (!inner) return NULL;
                east_recursive_type_set(wrapper, inner);
                /* A wrapper whose inner type comes back round to a wrapper —
                 * wrapper({id, ref(id)}), or wrappers that close on themselves
                 * — stands for no type (east_type_unwrap_recursive). */
                if (!east_type_unwrap_recursive(wrapper))
                    return type_value_refused(TYPE_VALUE_NO_TYPE);
                /* Intern: return canonical pointer so types containing
                 * this recursive type get consistent hash-based interning. */
                wrapper = east_recursive_type_intern(wrapper);
                /* Update the binding so later ref(id) lookups return canonical */
                ctx->ids[at].wrapper = wrapper;
                return wrapper;
            }
        }
        /* Unrecognized Recursive payload (malformed input): return an
         * unset wrapper rather than dereferencing junk. Note this is NOT
         * the legacy Recursive(Integer(depth)) form — that scheme, and the
         * speculative wrappers it resolved against, have been removed. */
        return east_recursive_type_new();
    }

    return NULL;
}

/* ================================================================== */
/*  east_variant_cases_in_order (public API)                           */
/* ================================================================== */

bool east_variant_cases_in_order(const char *const *names, size_t n)
{
    for (size_t i = 1; i < n; i++) {
        int order = strcmp(names[i - 1], names[i]);
        if (order < 0) continue;
        size_t cap = strlen(names[i - 1]) + strlen(names[i]) + 320;
        char *msg = malloc(cap);
        if (!msg) {
            east_builtin_error("the variant type lists its cases out of East's order");
            return false;
        }
        if (order == 0) {
            snprintf(msg, cap, "the variant type lists its case \"%s\" twice", names[i]);
        } else {
            snprintf(msg, cap,
                     "the variant type lists its case \"%s\" after \"%s\", out of East's order, "
                     "which sorts case names as strings, by code point. A TypeScript East before "
                     "east-workspace#1574 wrote it, listing a case named like an integer first: "
                     "re-export the package it came from, or reset the state stored under it",
                     names[i], names[i - 1]);
        }
        east_builtin_error(msg);
        free(msg);
        return false;
    }
    return true;
}

/* ================================================================== */
/*  east_type_from_value (public API)                                  */
/*                                                                     */
/*  Converts a decoded EastTypeType variant value -> EastType*.        */
/*  The input is an EastValue* of kind EAST_VAL_VARIANT.               */
/* ================================================================== */

EastType *east_type_from_value(EastValue *v)
{
    RecCtx ctx;
    rec_ctx_init(&ctx);
    EastType *result = east_type_from_value_ctx(v, &ctx);
    rec_ctx_free(&ctx);
    /* Intern recursive types — returns canonical pointer for pointer-based dedup */
    if (result && result->kind == EAST_TYPE_RECURSIVE) result = east_recursive_type_intern(result);
    return result;
}

/* ================================================================== */
/*  east_type_to_value                                                 */
/*                                                                     */
/*  Converts EastType* -> EastTypeType variant value (EastValue*).     */
/*  Inverse of east_type_from_value.                                   */
/*                                                                     */
/*  A recursive type is Recursive(wrapper({id, inner})), and each      */
/*  reference back to it inside inner is Recursive(ref(id)), under the */
/*  id east_type_structural_id gives it: a hash of its type table, so  */
/*  every runtime writes one type with one id.                         */
/* ================================================================== */

/* A recursive wrapper being written: refs to it inside its inner type are
 * written Recursive(ref(id)). */
typedef struct {
    EastType *wrapper;
} TVRec;

/* A type already written in this conversion, and the value it was written
 * as (one reference, the memo's own). */
typedef struct {
    EastType *type;
    EastValue *value;
} TVMemo;

typedef struct {
    /* The recursive wrappers whose inner type is being written, outermost
     * first. */
    TVRec *recs;
    size_t num_recs;
    size_t recs_cap;
    /* Per-conversion type->value memo (issue #83). Mirrors the TS reference's
     * persistent `toEastTypeValueCache` (libs/east/src/type_of_type.ts:119):
     * structurally-equal sub-types are the SAME interned EastType*, so the
     * same EastType* must yield the SAME (shared) EastValue* within one
     * conversion. The beast2 value encoder dedups by pointer identity, so
     * without this, two struct fields referencing the same interned type
     * emit their value sub-tree twice (302 bytes vs the TS-canonical 293).
     * Non-recursive composite kinds only; the cache OWNS one reference to
     * each stored value (released in east_type_to_value). */
    TVMemo *memo;
    size_t memo_len;
    size_t memo_cap;
} TVCtx;

/* Records `wrapper` as being written; false when memory cannot be had, and
 * then nothing is recorded, so the caller writes nothing either — a wrapper
 * written unrecorded would write its refs as wrappers again, without end. */
static bool tv_ctx_add_rec(TVCtx *ctx, EastType *wrapper)
{
    void *recs = ctx->recs;
    size_t cap = ctx->recs_cap;
    if (!east_grow(&recs, &cap, ctx->num_recs + 1, sizeof(TVRec))) return false;
    ctx->recs = recs;
    ctx->recs_cap = cap;
    ctx->recs[ctx->num_recs++] = (TVRec){.wrapper = wrapper};
    return true;
}

/* Per-conversion memo lookup (issue #83). Linear scan by pointer equality —
 * types per conversion are small, like the recursive-intern scan above.
 * On hit, retains and returns the cached value (caller owns the +1). */
static EastValue *tv_memo_lookup(TVCtx *ctx, EastType *type)
{
    for (size_t i = 0; i < ctx->memo_len; i++) {
        if (ctx->memo[i].type == type) {
            east_value_retain(ctx->memo[i].value);
            return ctx->memo[i].value;
        }
    }
    return NULL;
}

/* Store (type, result) in the memo; the cache holds its own +1 reference.
 * False when memory cannot be had: the caller then fails the conversion, as
 * a value written without the sharing would not be TypeScript's bytes. */
static bool tv_memo_store(TVCtx *ctx, EastType *type, EastValue *result)
{
    void *memo = ctx->memo;
    size_t cap = ctx->memo_cap;
    if (!east_grow(&memo, &cap, ctx->memo_len < 8 ? 8 : ctx->memo_len + 1, sizeof(TVMemo)))
        return false;
    ctx->memo = memo;
    ctx->memo_cap = cap;
    east_value_retain(result);
    ctx->memo[ctx->memo_len++] = (TVMemo){.type = type, .value = result};
    return true;
}

/* The case `case_name` of `vtype` holding `payload`, whose reference it takes
 * (east_variant_new retains its own). NULL when payload is NULL or memory
 * cannot be had. */
static EastValue *case_of(const char *case_name, EastValue *payload, EastType *vtype)
{
    EastValue *v = payload ? east_variant_new(case_name, payload, vtype) : NULL;
    east_value_release(payload);
    return v;
}

/* Appends `item` to `arr` and drops the caller's reference; false when the
 * push could not be made (east_array_push leaves the array as it was). */
static bool push_owned(EastValue *arr, EastValue *item)
{
    size_t before = east_array_len(arr);
    if (item) east_array_push(arr, item);
    east_value_release(item);
    return item && east_array_len(arr) == before + 1;
}

/* A field (or case) {name, type} of a Struct (or Variant) type value; takes
 * the reference to `type_val`. NULL when it is NULL or memory cannot be had. */
static EastValue *make_field_value(const char *name, EastValue *type_val)
{
    EastType *field_type = east_type_type->data.recursive.node; /* inner variant */
    EastType *field_struct_type = NULL;

    /* Find the Struct case to get the field struct type: {name: String, type: self} */
    for (size_t i = 0; i < field_type->data.variant.num_cases; i++) {
        if (strcmp(field_type->data.variant.cases[i].name, "Struct") == 0) {
            /* Struct case value is Array({name: String, type: self}) */
            field_struct_type = field_type->data.variant.cases[i].type->data.element;
            break;
        }
    }

    const char *names[] = {"name", "type"};
    EastValue *name_v = east_string(name);
    EastValue *vals[] = {name_v, type_val};
    EastValue *s = name_v && type_val ? east_struct_new(names, vals, 2, field_struct_type) : NULL;
    east_value_release(name_v);
    east_value_release(type_val);
    return s;
}

/* The type value of `type`, a reference the caller owns; NULL when memory
 * cannot be had. Every value it builds a part with is retained by that part
 * (east_variant_new, east_struct_new, east_array_push), so each reference
 * made here is dropped once the part holds its own. */
static EastValue *type_to_value_ctx(EastType *type, TVCtx *ctx)
{
    if (!type) return NULL;

    /* Check for self-reference: pointer matches a recursive wrapper.
     * Produce Recursive(variant("ref", id)). */
    for (size_t i = ctx->num_recs; i-- > 0;) {
        if (type == ctx->recs[i].wrapper) {
            /* A wrapper with no id — one another type has, or one memory
             * could not be had to name — is no value: the reason is posted. */
            int64_t id = east_type_structural_id(ctx->recs[i].wrapper);
            if (id < 0) return NULL;
            /* Get the Recursive case's variant type (VariantType({ref, wrapper})) */
            EastType *vtype = east_type_type->data.recursive.node;
            EastType *rec_case_type = vtype->data.variant.cases[TT_RECURSIVE].type;
            return case_of("Recursive", case_of("ref", east_integer(id), rec_case_type), vtype);
        }
    }

    if (type->kind == EAST_TYPE_RECURSIVE) {
        /* Recursive wrapper: produce Recursive(variant("wrapper", struct({id, inner}))),
         * under its id — named before its inner type is written, which refs
         * to it inside take; one with no id is no value, the reason posted. */
        int64_t id = east_type_structural_id(type);
        if (id < 0) return NULL;
        if (!tv_ctx_add_rec(ctx, type)) return NULL;
        EastValue *inner = type_to_value_ctx(type->data.recursive.node, ctx);
        ctx->num_recs--;

        EastType *vtype = east_type_type->data.recursive.node;
        EastType *rec_case_type = vtype->data.variant.cases[TT_RECURSIVE].type;
        EastType *wrapper_struct_type =
            rec_case_type->data.variant.cases[1].type; /* "wrapper" case */
        const char *w_names[] = {"id", "inner"};
        EastValue *id_v = east_integer(id);
        EastValue *w_vals[] = {id_v, inner};
        EastValue *ws =
            id_v && inner ? east_struct_new(w_names, w_vals, 2, wrapper_struct_type) : NULL;
        east_value_release(id_v);
        east_value_release(inner);
        return case_of("Recursive", case_of("wrapper", ws, rec_case_type), vtype);
    }

    EastType *vtype = east_type_type->data.recursive.node; /* inner variant */

    /* Memo lookup for non-recursive composite kinds (issue #83). Primitives
     * are cheap singletons and not worth caching; EAST_TYPE_RECURSIVE is
     * handled above. A hit returns a shared value (retained for the caller).
     * Only with no recursive wrapper in scope, as the TS reference caches only
     * with no RecursiveType on its stack: a value made inside a wrapper may
     * hold Recursive(ref) back-references, which name the wrapper only within
     * it — served outside it (an interned Dict<String, P> both inside P and
     * beside it), a ref would name no wrapper, and a collection manifest's
     * normalized type would not decode. */
    bool memoizable = false;
    switch (type->kind) {
    case EAST_TYPE_ARRAY:
    case EAST_TYPE_SET:
    case EAST_TYPE_REF:
    case EAST_TYPE_VECTOR:
    case EAST_TYPE_MATRIX:
    case EAST_TYPE_DICT:
    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT:
    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION:
        memoizable = true;
        break;
    default:
        break;
    }
    if (ctx->num_recs > 0) memoizable = false;
    if (memoizable) {
        EastValue *cached = tv_memo_lookup(ctx, type);
        if (cached) return cached;
    }

    EastValue *result = NULL;

    switch (type->kind) {
    case EAST_TYPE_NEVER:
        return east_variant_new("Never", east_null(), vtype);
    case EAST_TYPE_NULL:
        return east_variant_new("Null", east_null(), vtype);
    case EAST_TYPE_BOOLEAN:
        return east_variant_new("Boolean", east_null(), vtype);
    case EAST_TYPE_INTEGER:
        return east_variant_new("Integer", east_null(), vtype);
    case EAST_TYPE_FLOAT:
        return east_variant_new("Float", east_null(), vtype);
    case EAST_TYPE_STRING:
        return east_variant_new("String", east_null(), vtype);
    case EAST_TYPE_DATETIME:
        return east_variant_new("DateTime", east_null(), vtype);
    case EAST_TYPE_BLOB:
        return east_variant_new("Blob", east_null(), vtype);

    case EAST_TYPE_ARRAY:
        result = case_of("Array", type_to_value_ctx(type->data.element, ctx), vtype);
        break;
    case EAST_TYPE_SET:
        result = case_of("Set", type_to_value_ctx(type->data.element, ctx), vtype);
        break;
    case EAST_TYPE_REF:
        result = case_of("Ref", type_to_value_ctx(type->data.element, ctx), vtype);
        break;
    case EAST_TYPE_VECTOR:
        result = case_of("Vector", type_to_value_ctx(type->data.element, ctx), vtype);
        break;
    case EAST_TYPE_MATRIX:
        result = case_of("Matrix", type_to_value_ctx(type->data.element, ctx), vtype);
        break;

    case EAST_TYPE_DICT: {
        EastValue *key = type_to_value_ctx(type->data.dict.key, ctx);
        EastValue *val = key ? type_to_value_ctx(type->data.dict.value, ctx) : NULL;
        /* Find Dict case type: {key: self, value: self} */
        EastType *dict_struct = NULL;
        for (size_t i = 0; i < vtype->data.variant.num_cases; i++) {
            if (strcmp(vtype->data.variant.cases[i].name, "Dict") == 0) {
                dict_struct = vtype->data.variant.cases[i].type;
                break;
            }
        }
        const char *names[] = {"key", "value"};
        EastValue *vals[] = {key, val};
        EastValue *payload = key && val ? east_struct_new(names, vals, 2, dict_struct) : NULL;
        east_value_release(key);
        east_value_release(val);
        result = case_of("Dict", payload, vtype);
        break;
    }

    case EAST_TYPE_STRUCT:
    case EAST_TYPE_VARIANT: {
        bool is_struct = (type->kind == EAST_TYPE_STRUCT);
        size_t n = is_struct ? type->data.struct_.num_fields : type->data.variant.num_cases;
        EastTypeField *fields = is_struct ? type->data.struct_.fields : type->data.variant.cases;

        /* Build array of {name: String, type: EastTypeType} */
        const char *case_name = is_struct ? "Struct" : "Variant";
        EastType *arr_type = NULL;
        for (size_t i = 0; i < vtype->data.variant.num_cases; i++) {
            if (strcmp(vtype->data.variant.cases[i].name, case_name) == 0) {
                arr_type = vtype->data.variant.cases[i].type;
                break;
            }
        }
        EastValue *arr = east_array_new(arr_type ? arr_type->data.element : NULL);
        for (size_t i = 0; arr && i < n; i++) {
            EastValue *field =
                make_field_value(fields[i].name, type_to_value_ctx(fields[i].type, ctx));
            if (!push_owned(arr, field)) {
                east_value_release(arr);
                arr = NULL;
            }
        }
        result = case_of(case_name, arr, vtype);
        break;
    }

    case EAST_TYPE_FUNCTION:
    case EAST_TYPE_ASYNC_FUNCTION: {
        bool is_async = (type->kind == EAST_TYPE_ASYNC_FUNCTION);
        const char *case_name = is_async ? "AsyncFunction" : "Function";
        size_t ni = type->data.function.num_inputs;

        /* Build inputs array */
        EastValue *inputs = east_array_new(east_type_type);
        for (size_t i = 0; inputs && i < ni; i++) {
            if (!push_owned(inputs, type_to_value_ctx(type->data.function.inputs[i], ctx))) {
                east_value_release(inputs);
                inputs = NULL;
            }
        }
        EastValue *output = inputs ? type_to_value_ctx(type->data.function.output, ctx) : NULL;

        /* Find function case type: {inputs: Array(self), output: self} */
        EastType *fn_struct = NULL;
        for (size_t i = 0; i < vtype->data.variant.num_cases; i++) {
            if (strcmp(vtype->data.variant.cases[i].name, case_name) == 0) {
                fn_struct = vtype->data.variant.cases[i].type;
                break;
            }
        }
        const char *names[] = {"inputs", "output"};
        EastValue *vals[] = {inputs, output};
        EastValue *payload = inputs && output ? east_struct_new(names, vals, 2, fn_struct) : NULL;
        east_value_release(inputs);
        east_value_release(output);
        result = case_of(case_name, payload, vtype);
        break;
    }

    case EAST_TYPE_RECURSIVE:
        /* Already handled above; unreachable */
        return NULL;
    }

    /* Store composite results so a later occurrence of the same interned
     * EastType* shares this exact EastValue* (issue #83). The cache holds its
     * own reference; the caller's +1 is separate. */
    if (memoizable && result && !tv_memo_store(ctx, type, result)) {
        east_value_release(result);
        return NULL;
    }

    return result;
}

EastValue *east_type_to_value(EastType *type)
{
    if (!type) return NULL;
    if (!east_type_type) east_type_of_type_init();
    if (!east_type_type) return NULL; /* the descriptors could not be built */
    TVCtx ctx = {
        .recs = NULL, .num_recs = 0, .recs_cap = 0, .memo = NULL, .memo_len = 0, .memo_cap = 0};
    EastValue *result = type_to_value_ctx(type, &ctx);
    /* Release the memo cache's own references (issue #83). Each stored value
     * got exactly one retain on store; this balances it. The result tree holds
     * its own references independently, so it survives. */
    for (size_t i = 0; i < ctx.memo_len; i++)
        east_value_release(ctx.memo[i].value);
    free(ctx.memo);
    free(ctx.recs);
    return result;
}

/* ================================================================== */
/*  Helpers for ir_from_value                                          */
/* ================================================================== */

/* Get a string field from a struct value by index. */
static inline const char *get_str_idx(EastValue *s, size_t idx)
{
    EastValue *v = east_struct_get_field_idx(s, idx);
    if (!v || v->kind != EAST_VAL_STRING) return "";
    return v->data.string.data;
}

static inline bool get_bool_idx(EastValue *s, size_t idx)
{
    EastValue *v = east_struct_get_field_idx(s, idx);
    if (!v || v->kind != EAST_VAL_BOOLEAN) return false;
    return v->data.boolean;
}

static inline EastValue *get_field_idx(EastValue *s, size_t idx)
{
    return east_struct_get_field_idx(s, idx);
}

/* Convert a label struct to a string (just the name field) */
static const char *label_from_value(EastValue *label_v)
{
    if (!label_v || label_v->kind != EAST_VAL_STRUCT) return NULL;
    return get_str_idx(label_v, LABEL_NAME);
}

/* ================================================================== */
/*  Type interning for IR conversion                                   */
/*                                                                     */
/*  Large recursive types (e.g. UIComponentType) appear on hundreds    */
/*  of IR nodes.  Without interning, each node gets its own EastType*  */
/*  copy, causing O(N * type_size) allocation and massive GC overhead  */
/*  (GC must traverse every tracked object per collection cycle).      */
/*                                                                     */
/*  Strategy: build the type, then check if an identical type already  */
/*  exists via east_type_equal (which now handles Recursive types via  */
/*  co-inductive cycle detection).  Typically <20 unique types per IR  */
/*  so the linear scan is fast with very high hit rate.                */
/* ================================================================== */

/*
 * Type value cache: maps EastValue* type descriptors → EastType*.
 *
 * The EastValue variant tree describing a type is FINITE (Recursive
 * self-references are integer depth markers, not pointer cycles).
 * We hash the tree to a 64-bit fingerprint for O(1) lookup, falling
 * back to east_value_equal only on the rare hash collision.
 *
 * The hash is computed once per type_cache_get call.  With ~101
 * unique types and 64-bit hashes, collisions are negligible.
 */

/*
 * Type cache: maps EastValue* pointer → EastType*.
 *
 * Works because the beast2 decoder deduplicates Struct/Variant values
 * by byte range — identical bytes produce the same EastValue pointer.
 * So pointer equality is sufficient for cache lookup: O(1).
 */
typedef struct {
    EastValue *value; /* a type value (borrowed: it lives as long as the IR value) */
    EastType *type;   /* what it converts to (immortal) */
} TypeOfValue;

/* One conversion of an IR value (east_ir_from_value): the types its nodes'
 * type values convert to, and whether it has failed. Each conversion has its
 * own, so conversions on several threads at once, or one inside another,
 * never share state. Once `failed` is set every node converts to nothing, so
 * a refusal deep in the program ends the walk at once, and the whole program
 * is refused — with the reason posted through east_builtin_error by the part
 * that refused it. */
typedef struct {
    TypeOfValue *types;
    size_t len, cap;
    bool failed;
} IRConv;

#define IR_CONV_NO_MEMORY "out of memory loading the program"

/* Fails the conversion, posting `why` unless it has failed already (the
 * first reason is the one kept). */
static void conv_fail(IRConv *cv, const char *why)
{
    if (cv->failed) return;
    cv->failed = true;
    east_builtin_error(why);
}

static EastType *type_cache_get(IRConv *cv, EastValue *tv)
{
    if (!tv) return NULL;

    /* Check the cache (pointer equality) */
    for (size_t i = 0; i < cv->len; i++) {
        if (cv->types[i].value == tv) return cv->types[i].type;
    }

    /* Fall back to value equality for non-deduped values */
    for (size_t i = 0; i < cv->len; i++) {
        if (east_value_equal(cv->types[i].value, tv)) {
            cv->types[i].value = tv;
            return cv->types[i].type;
        }
    }

    /* Cache miss — build the type */
    EastType *type = east_type_from_value(tv);
    if (!type) return NULL;

    /* A type the cache has no room for is still this node's: the next node
     * of it converts its type value again. */
    void *grown = cv->types;
    size_t cap = cv->cap;
    if (east_grow(&grown, &cap, cv->len < 32 ? 32 : cv->len + 1, sizeof(TypeOfValue))) {
        cv->types = grown;
        cv->cap = cap;
        cv->types[cv->len++] = (TypeOfValue){.value = tv, .type = type};
    }
    return type;
}

/* Convert type field (EastTypeType variant) to EastType*, with caching. A
 * type value that converts to no type fails the program: every node has one,
 * and the evaluator reads it. Its reason is east_type_from_value's. */
static EastType *type_field(IRConv *cv, EastValue *s)
{
    EastType *type = type_cache_get(cv, east_struct_get_field_idx(s, IR_TYPE));
    if (!type) {
        char *why = east_builtin_get_error();
        conv_fail(cv, why ? why : "a node's type does not convert to a type");
        free(why);
    }
    return type;
}

/* Convert a literal value (LiteralValueType variant) to EastValue* */
static EastValue *literal_from_value(EastValue *v)
{
    if (!v || v->kind != EAST_VAL_VARIANT) return east_null();
    const char *tag = east_variant_case_name(v);
    EastValue *payload = v->data.variant.value;

    if (strcmp(tag, "Null") == 0) return east_null();
    if (strcmp(tag, "Boolean") == 0) return east_boolean(payload->data.boolean);
    if (strcmp(tag, "Integer") == 0) return east_integer(payload->data.integer);
    if (strcmp(tag, "Float") == 0) return east_float(payload->data.float64);
    if (strcmp(tag, "String") == 0)
        return east_string_len(payload->data.string.data, payload->data.string.len);
    if (strcmp(tag, "DateTime") == 0) return east_datetime(payload->data.datetime);
    if (strcmp(tag, "Blob") == 0) return east_blob(payload->data.blob.data, payload->data.blob.len);

    return east_null();
}

/* Forward declaration */
static IRNode *convert_ir(IRConv *cv, EastValue *v);

/* Release a temporary array of IRNode* after passing to an ir_* constructor
 * (which retains via ir_nodes_dup).  Releases each element and frees array. */
static void free_temp_nodes(IRNode **nodes, size_t n)
{
    if (!nodes) return;
    for (size_t i = 0; i < n; i++) {
        if (nodes[i]) ir_node_release(nodes[i]);
    }
    free(nodes);
}

/* Release a temporary array of EastType* after passing to an ir_* constructor
 * (which retains via ir_types_dup).  Releases each element and frees array. */
static void free_temp_types(EastType **types, size_t n)
{
    if (!types) return;
    for (size_t i = 0; i < n; i++) {
        if (types[i]) east_type_release(types[i]);
    }
    free(types);
}

/* Convert an array of IR values to an array of IRNode*. The count is set
 * only with the array, so a builder never sees one without the other. */
static IRNode **convert_ir_array(IRConv *cv, EastValue *arr, size_t *out_count)
{
    *out_count = 0;
    if (!arr || arr->kind != EAST_VAL_ARRAY) return NULL;
    size_t n = arr->data.array.len;
    if (n == 0) return NULL;
    IRNode **nodes = east_calloc_array(n, sizeof(IRNode *));
    if (!nodes) {
        conv_fail(cv, IR_CONV_NO_MEMORY);
        return NULL;
    }
    *out_count = n;
    for (size_t i = 0; i < n; i++) {
        nodes[i] = convert_ir(cv, arr->data.array.items[i]);
    }
    return nodes;
}

/* Convert an array of type values to EastType**, with interning */
static EastType **convert_type_array(IRConv *cv, EastValue *arr, size_t *out_count)
{
    *out_count = 0;
    if (!arr || arr->kind != EAST_VAL_ARRAY) return NULL;
    size_t n = arr->data.array.len;
    if (n == 0) return NULL;
    EastType **types = east_calloc_array(n, sizeof(EastType *));
    if (!types) {
        conv_fail(cv, IR_CONV_NO_MEMORY);
        return NULL;
    }
    *out_count = n;
    for (size_t i = 0; i < n; i++) {
        types[i] = type_cache_get(cv, arr->data.array.items[i]);
        if (!types[i]) {
            char *why = east_builtin_get_error();
            conv_fail(cv, why ? why : "a type parameter does not convert to a type");
            free(why);
        }
    }
    return types;
}

/* A copy of `s` for a node under construction; NULL, with the conversion
 * failed, when it cannot be had. */
static char *conv_strdup(IRConv *cv, const char *s)
{
    char *copy = strdup(s);
    if (!copy) conv_fail(cv, IR_CONV_NO_MEMORY);
    return copy;
}

/* Extract IRVariable info from a Variable IR node value */
static IRVariable var_from_ir_value(IRConv *cv, EastValue *v)
{
    IRVariable var = {0};
    if (!v || v->kind != EAST_VAL_VARIANT) return var;
    EastValue *s = v->data.variant.value;
    var.name = conv_strdup(cv, get_str_idx(s, VAR_NAME));
    var.mutable = get_bool_idx(s, VAR_MUTABLE);
    var.captured = get_bool_idx(s, VAR_CAPTURED);
    EastValue *loc_id_v = get_field_idx(s, IR_LOC_ID);
    if (loc_id_v && loc_id_v->kind == EAST_VAL_INTEGER) var.loc_id = loc_id_v->data.integer;
    return var;
}

/* ================================================================== */
/*  east_ir_from_value                                                 */
/* ================================================================== */

/* Copy loc_id from IR variant struct to IRNode (lazy — no resolution) */
static void apply_location(IRNode *node, EastValue *s)
{
    if (!node || !s) return;
    EastValue *loc_id_v = get_field_idx(s, IR_LOC_ID);
    if (!loc_id_v || loc_id_v->kind != EAST_VAL_INTEGER) return;
    node->loc_id = loc_id_v->data.integer;
}

/* Helper: convert IR and apply location from struct s */
static IRNode *with_loc(IRNode *node, EastValue *s)
{
    apply_location(node, s);
    return node;
}

/* Every node of a program converts, or the program does not: a node that
 * cannot be built fails the conversion (IRConv), and the caller is handed
 * nothing. A child of a node is always an IR value — the IR type says so —
 * so one that is not fails it too. */
static IRNode *convert_ir(IRConv *cv, EastValue *v)
{
    if (cv->failed) return NULL;
    if (!v || v->kind != EAST_VAL_VARIANT) {
        conv_fail(cv, "the program holds a part that is no IR node");
        return NULL;
    }
    /* A program nested past what the thread's stack holds — or one that holds
     * itself, which a beast2 blob can spell by aliasing an array inside
     * itself — is refused, as a call nested too deeply is (stack_guard.c),
     * rather than overflowing the stack. */
    if (east_stack_exhausted()) {
        conv_fail(cv, "the program is nested too deeply to load");
        return NULL;
    }

    size_t ci = v->data.variant.case_idx;
    const char *tag = east_variant_case_name(v); /* kept for AsyncFunction strcmp */
    EastValue *s = v->data.variant.value;        /* struct payload */
    EastType *type = type_field(cv, s);
    IRNode *result = NULL;
    if (cv->failed) goto cleanup;

    /* ----- Value ----- */
    /* Value: { type, location, value } — field 2 = value */
    if (ci == IR_Value) {
        EastValue *lit = literal_from_value(get_field_idx(s, 2));
        if (!lit) goto cleanup;
        result = with_loc(ir_value(type, lit), s);
        east_value_release(lit); /* ir_value retained it */
        goto cleanup;
    }

    /* ----- Variable ----- */
    /* Variable: { type, location, name, mutable, captured } */
    if (ci == IR_Variable) {
        result = with_loc(ir_variable(type, get_str_idx(s, VAR_NAME), get_bool_idx(s, VAR_MUTABLE),
                                      get_bool_idx(s, VAR_CAPTURED)),
                          s);
        goto cleanup;
    }

    /* ----- Let ----- */
    /* Let: { type, location, variable, value } — 2=variable, 3=value */
    if (ci == IR_Let) {
        EastValue *var_v = get_field_idx(s, 2);
        IRVariable var = var_from_ir_value(cv, var_v);
        IRNode *val = convert_ir(cv, get_field_idx(s, 3));
        result = with_loc(ir_let(type, var.name, var.mutable, var.captured, val), s);
        ir_node_release(val);
        free(var.name);
        goto cleanup;
    }

    /* ----- Assign ----- */
    /* Assign: { type, location, variable, value } — 2=variable, 3=value */
    if (ci == IR_Assign) {
        EastValue *var_v = get_field_idx(s, 2);
        const char *name = "";
        if (var_v && var_v->kind == EAST_VAL_VARIANT) {
            EastValue *vs = var_v->data.variant.value;
            name = get_str_idx(vs, VAR_NAME);
        }
        IRNode *val = convert_ir(cv, get_field_idx(s, 3));
        result = with_loc(ir_assign(type, name, val), s);
        ir_node_release(val);
        goto cleanup;
    }

    /* ----- As (type cast) ----- */
    /* As: { type, location, value } — 0=type, 2=value
     *
     * Propagate the As target type onto the inner IR node. Without this
     * the inner node retains its narrow literal type (e.g. `some(x)` with
     * inferred `VariantType({some: T})`) and IR_VARIANT at eval time
     * builds `east_variant_new(case_name, v, narrow_type)`, storing a
     * case_idx that's relative to the narrow type's sorted case list.
     * When such a value is later stored in a widened container
     * (e.g. `OptionType(T) = VariantType({none, some})`), the case_idx
     * from the narrow type points at the wrong case of the wider type —
     * producing silent corruption at encode/print time.
     *
     * Honouring the As annotation here means the inner node sees the
     * widened type at construction, so case_idx is correct from day one. */
    if (ci == IR_As) {
        IRNode *inner = convert_ir(cv, get_field_idx(s, 2));
        if (inner && type) {
            if (inner->type) east_type_release(inner->type);
            inner->type = type;
            east_type_retain(type);
        }
        result = inner;
        goto cleanup;
    }

    /* ----- Block ----- */
    /* Block: { type, location, statements } — 2=statements */
    if (ci == IR_Block) {
        size_t n;
        IRNode **stmts = convert_ir_array(cv, get_field_idx(s, 2), &n);
        result = with_loc(ir_block(type, stmts, n), s);
        free_temp_nodes(stmts, n);
        goto cleanup;
    }

    /* ----- IfElse ----- */
    /* IfElse: { type, location, ifs, else_body } — 2=ifs, 3=else_body */
    if (ci == IR_IfElse) {
        EastValue *ifs = get_field_idx(s, 2);
        IRNode *else_body = convert_ir(cv, get_field_idx(s, 3));

        /* Chain if/elif branches from right to left */
        if (!ifs || ifs->kind != EAST_VAL_ARRAY || ifs->data.array.len == 0) {
            result = else_body;
            goto cleanup;
        }

        result = else_body;
        for (size_t i = ifs->data.array.len; i > 0; i--) {
            EastValue *branch = ifs->data.array.items[i - 1];
            IRNode *pred = convert_ir(cv, east_struct_get_field_idx(branch, IF_PRED));
            IRNode *body = convert_ir(cv, east_struct_get_field_idx(branch, IF_BODY));
            IRNode *next = ir_if_else(type, pred, body, result);
            if (!next) conv_fail(cv, IR_CONV_NO_MEMORY);
            ir_node_release(pred);
            ir_node_release(body);
            ir_node_release(result);
            result = next;
        }
        with_loc(result, s);
        goto cleanup;
    }

    /* ----- Match ----- */
    /* Match: { type, location, variant, cases } — 2=variant, 3=cases */
    if (ci == IR_Match) {
        IRNode *expr = convert_ir(cv, get_field_idx(s, 2));
        EastValue *cases_v = get_field_idx(s, 3);
        size_t nc = cases_v && cases_v->kind == EAST_VAL_ARRAY ? cases_v->data.array.len : 0;
        IRMatchCase *cases = east_calloc_array(nc, sizeof(IRMatchCase));
        if (!cases) {
            conv_fail(cv, IR_CONV_NO_MEMORY);
            ir_node_release(expr);
            goto cleanup;
        }
        for (size_t i = 0; i < nc; i++) {
            EastValue *c = cases_v->data.array.items[i];
            cases[i].case_name = conv_strdup(cv, get_str_idx(c, MC_CASE));
            EastValue *var_v = east_struct_get_field_idx(c, MC_VAR);
            if (var_v && var_v->kind == EAST_VAL_VARIANT) {
                EastValue *vs = var_v->data.variant.value;
                cases[i].bind.name = conv_strdup(cv, get_str_idx(vs, VAR_NAME));
                /* Compiler/JSON path: sub-node Variable locations not
                 * reconstructed. Left as NULL — round-trip through JSON
                 * loses debug info for sub-node Variables. */
            }
            cases[i].body = convert_ir(cv, east_struct_get_field_idx(c, MC_BODY));
        }
        result = with_loc(ir_match(type, expr, cases, nc), s);
        ir_node_release(expr);
        for (size_t i = 0; i < nc; i++) {
            ir_node_release(cases[i].body);
            free(cases[i].case_name);
            free(cases[i].bind.name);
        }
        free(cases);
        goto cleanup;
    }

    /* ----- While ----- */
    /* While: { type, location, predicate, label, body } — 2=predicate, 3=label, 4=body */
    if (ci == IR_While) {
        IRNode *cond = convert_ir(cv, get_field_idx(s, 2));
        IRNode *body = convert_ir(cv, get_field_idx(s, 4));
        const char *label = label_from_value(get_field_idx(s, 3));
        result = with_loc(ir_while(type, cond, body, label), s);
        ir_node_release(cond);
        ir_node_release(body);
        goto cleanup;
    }

    /* ----- ForArray ----- */
    /* ForArray: { type, location, array, label, key, value, body } — 2=array, 3=label, 4=key,
     * 5=value, 6=body */
    if (ci == IR_ForArray) {
        IRNode *arr = convert_ir(cv, get_field_idx(s, 2));
        IRNode *body = convert_ir(cv, get_field_idx(s, 6));
        const char *label = label_from_value(get_field_idx(s, 3));
        EastValue *val_v = get_field_idx(s, 5);
        EastValue *key_v = get_field_idx(s, 4);
        const char *val_name = "";
        const char *idx_name = NULL;
        if (val_v && val_v->kind == EAST_VAL_VARIANT) {
            val_name = get_str_idx(val_v->data.variant.value, VAR_NAME);
        }
        if (key_v && key_v->kind == EAST_VAL_VARIANT) {
            idx_name = get_str_idx(key_v->data.variant.value, VAR_NAME);
        }
        result = with_loc(ir_for_array(type, val_name, idx_name, arr, body, label), s);
        ir_node_release(arr);
        ir_node_release(body);
        goto cleanup;
    }

    /* ----- ForSet ----- */
    /* ForSet: { type, location, set, label, key, body } — 2=set, 3=label, 4=key, 5=body */
    if (ci == IR_ForSet) {
        IRNode *set = convert_ir(cv, get_field_idx(s, 2));
        IRNode *body = convert_ir(cv, get_field_idx(s, 5));
        const char *label = label_from_value(get_field_idx(s, 3));
        EastValue *key_v = get_field_idx(s, 4);
        const char *var_name = "";
        if (key_v && key_v->kind == EAST_VAL_VARIANT) {
            var_name = get_str_idx(key_v->data.variant.value, VAR_NAME);
        }
        result = with_loc(ir_for_set(type, var_name, set, body, label), s);
        ir_node_release(set);
        ir_node_release(body);
        goto cleanup;
    }

    /* ----- ForDict ----- */
    /* ForDict: { type, location, dict, label, key, value, body } — 2=dict, 3=label, 4=key, 5=value,
     * 6=body */
    if (ci == IR_ForDict) {
        IRNode *dict = convert_ir(cv, get_field_idx(s, 2));
        IRNode *body = convert_ir(cv, get_field_idx(s, 6));
        const char *label = label_from_value(get_field_idx(s, 3));
        EastValue *key_v = get_field_idx(s, 4);
        EastValue *val_v = get_field_idx(s, 5);
        const char *key_name = "";
        const char *val_name = "";
        if (key_v && key_v->kind == EAST_VAL_VARIANT) {
            key_name = get_str_idx(key_v->data.variant.value, VAR_NAME);
        }
        if (val_v && val_v->kind == EAST_VAL_VARIANT) {
            val_name = get_str_idx(val_v->data.variant.value, VAR_NAME);
        }
        result = with_loc(ir_for_dict(type, key_name, val_name, dict, body, label), s);
        ir_node_release(dict);
        ir_node_release(body);
        goto cleanup;
    }

    /* ----- Function / AsyncFunction ----- */
    /* Function: { type, location, captures, parameters, body } — 2=captures, 3=parameters, 4=body
     */
    if (ci == IR_Function || ci == IR_AsyncFunction) {
        EastValue *caps_v = get_field_idx(s, 2);
        EastValue *params_v = get_field_idx(s, 3);
        IRNode *body = convert_ir(cv, get_field_idx(s, 4));

        size_t nc = caps_v && caps_v->kind == EAST_VAL_ARRAY ? caps_v->data.array.len : 0;
        size_t np = params_v && params_v->kind == EAST_VAL_ARRAY ? params_v->data.array.len : 0;

        IRVariable *captures = east_calloc_array(nc, sizeof(IRVariable));
        IRVariable *params = east_calloc_array(np, sizeof(IRVariable));
        if (!captures || !params) {
            conv_fail(cv, IR_CONV_NO_MEMORY);
            nc = np = 0; /* nothing of either to free but the arrays */
        }

        for (size_t i = 0; i < nc; i++) {
            captures[i] = var_from_ir_value(cv, caps_v->data.array.items[i]);
        }
        for (size_t i = 0; i < np; i++) {
            params[i] = var_from_ir_value(cv, params_v->data.array.items[i]);
        }

        /* ci is an IR case index here (IR_Function / IR_AsyncFunction), not a
         * type-table case — compare against IR_AsyncFunction, not the unrelated
         * TT_ASYNC_FUNCTION constant, or every async fn decodes as IR_Function. */
        if (ci == IR_AsyncFunction) {
            result = with_loc(ir_async_function(type, captures, nc, params, np, body), s);
        } else {
            result = with_loc(ir_function(type, captures, nc, params, np, body), s);
        }
        /* Store original IR variant value for serialization.
         * Skip for arena values (ref_count < 0 / immortal) — they are freed
         * in bulk after IR conversion and must not be referenced later. */
        if (result && v->ref_count >= 0) {
            result->data.function.source_ir = v;
            east_value_retain(v);
        }
        ir_node_release(body);
        for (size_t i = 0; i < nc; i++)
            free(captures[i].name);
        free(captures);
        for (size_t i = 0; i < np; i++)
            free(params[i].name);
        free(params);
        goto cleanup;
    }

    /* ----- Call / CallAsync ----- */
    /* Call: { type, location, function, arguments } — 2=function, 3=arguments */
    if (ci == IR_Call || ci == IR_CallAsync) {
        IRNode *func = convert_ir(cv, get_field_idx(s, 2));
        size_t n;
        IRNode **args = convert_ir_array(cv, get_field_idx(s, 3), &n);
        if (ci == IR_CallAsync) {
            result = with_loc(ir_call_async(type, func, args, n), s);
        } else {
            result = with_loc(ir_call(type, func, args, n), s);
        }
        ir_node_release(func);
        free_temp_nodes(args, n);
        goto cleanup;
    }

    /* ----- Platform ----- */
    /* Platform: { type, location, name, type_parameters, arguments, async, optional } — 2=name,
     * 3=tp, 4=args, 5=async, 6=optional */
    if (ci == IR_Platform) {
        const char *name = get_str_idx(s, 2);
        bool is_async = get_bool_idx(s, 5);
        bool is_optional = get_bool_idx(s, 6);
        size_t ntp, nargs;
        EastType **tp = convert_type_array(cv, get_field_idx(s, 3), &ntp);
        IRNode **args = convert_ir_array(cv, get_field_idx(s, 4), &nargs);
        result = with_loc(ir_platform(type, name, tp, ntp, args, nargs, is_async, is_optional), s);
        free_temp_types(tp, ntp);
        free_temp_nodes(args, nargs);
        goto cleanup;
    }

    /* ----- Builtin ----- */
    /* Builtin: { type, location, builtin, type_parameters, arguments } — 2=builtin, 3=tp, 4=args */
    if (ci == IR_Builtin) {
        const char *name = get_str_idx(s, 2);
        size_t ntp, nargs;
        EastType **tp = convert_type_array(cv, get_field_idx(s, 3), &ntp);
        IRNode **args = convert_ir_array(cv, get_field_idx(s, 4), &nargs);
        result = with_loc(ir_builtin(type, name, tp, ntp, args, nargs), s);
        free_temp_types(tp, ntp);
        free_temp_nodes(args, nargs);
        goto cleanup;
    }

    /* ----- Return ----- */
    /* Return: { type, location, value } — 2=value */
    if (ci == IR_Return) {
        IRNode *val = convert_ir(cv, get_field_idx(s, 2));
        result = with_loc(ir_return(type, val), s);
        ir_node_release(val);
        goto cleanup;
    }

    /* ----- Break ----- */
    /* Break: { type, location, label } — 2=label */
    if (ci == IR_Break) {
        const char *label = label_from_value(get_field_idx(s, 2));
        result = with_loc(ir_break(label), s);
        goto cleanup;
    }

    /* ----- Continue ----- */
    /* Continue: { type, location, label } — 2=label */
    if (ci == IR_Continue) {
        const char *label = label_from_value(get_field_idx(s, 2));
        result = with_loc(ir_continue(label), s);
        goto cleanup;
    }

    /* ----- Error ----- */
    /* Error: { type, location, message } — 2=message */
    if (ci == IR_Error) {
        IRNode *msg = convert_ir(cv, get_field_idx(s, 2));
        result = with_loc(ir_error(type, msg), s);
        ir_node_release(msg);
        goto cleanup;
    }

    /* ----- TryCatch ----- */
    /* TryCatch: { type, location, try_body, catch_body, message, stack, finally_body } — 2=try,
     * 3=catch, 4=msg, 5=stack, 6=finally */
    if (ci == IR_TryCatch) {
        IRNode *try_body = convert_ir(cv, get_field_idx(s, 2));
        IRNode *catch_body = convert_ir(cv, get_field_idx(s, 3));
        EastValue *msg_v = get_field_idx(s, 4);
        const char *message_var = "";
        if (msg_v && msg_v->kind == EAST_VAL_VARIANT) {
            message_var = get_str_idx(msg_v->data.variant.value, VAR_NAME);
        }
        EastValue *stack_v = get_field_idx(s, 5);
        const char *stack_var = "";
        if (stack_v && stack_v->kind == EAST_VAL_VARIANT) {
            stack_var = get_str_idx(stack_v->data.variant.value, VAR_NAME);
        }
        IRNode *finally_body = convert_ir(cv, get_field_idx(s, 6));
        result = with_loc(
            ir_try_catch(type, try_body, message_var, stack_var, catch_body, finally_body), s);
        ir_node_release(try_body);
        ir_node_release(catch_body);
        ir_node_release(finally_body);
        goto cleanup;
    }

    /* ----- NewArray ----- */
    /* NewArray: { type, location, values } — 2=values */
    if (ci == IR_NewArray) {
        size_t n;
        IRNode **items = convert_ir_array(cv, get_field_idx(s, 2), &n);
        result = with_loc(ir_new_array(type, items, n), s);
        free_temp_nodes(items, n);
        goto cleanup;
    }

    /* ----- NewSet ----- */
    /* NewSet: { type, location, values } — 2=values */
    if (ci == IR_NewSet) {
        size_t n;
        IRNode **items = convert_ir_array(cv, get_field_idx(s, 2), &n);
        result = with_loc(ir_new_set(type, items, n), s);
        free_temp_nodes(items, n);
        goto cleanup;
    }

    /* ----- NewDict ----- */
    /* NewDict: { type, location, values } — 2=values; each entry: { key, value } */
    if (ci == IR_NewDict) {
        EastValue *vals = get_field_idx(s, 2);
        size_t n = (vals && vals->kind == EAST_VAL_ARRAY) ? vals->data.array.len : 0;
        IRNode **keys = east_calloc_array(n, sizeof(IRNode *));
        IRNode **values = east_calloc_array(n, sizeof(IRNode *));
        if (!keys || !values) {
            conv_fail(cv, IR_CONV_NO_MEMORY);
            free(keys);
            free(values);
            goto cleanup;
        }
        for (size_t i = 0; i < n; i++) {
            EastValue *entry = vals->data.array.items[i];
            keys[i] = convert_ir(cv, east_struct_get_field_idx(entry, KV_KEY));
            values[i] = convert_ir(cv, east_struct_get_field_idx(entry, KV_VALUE));
        }
        result = with_loc(ir_new_dict(type, keys, values, n), s);
        free_temp_nodes(keys, n);
        free_temp_nodes(values, n);
        goto cleanup;
    }

    /* ----- NewRef ----- */
    /* NewRef: { type, location, value } — 2=value */
    if (ci == IR_NewRef) {
        IRNode *val = convert_ir(cv, get_field_idx(s, 2));
        result = with_loc(ir_new_ref(type, val), s);
        ir_node_release(val);
        goto cleanup;
    }

    /* ----- NewVector ----- */
    /* NewVector: { type, location, values } — 2=values */
    if (ci == IR_NewVector) {
        size_t n;
        IRNode **items = convert_ir_array(cv, get_field_idx(s, 2), &n);
        result = with_loc(ir_new_vector(type, items, n), s);
        free_temp_nodes(items, n);
        goto cleanup;
    }

    /* ----- Struct ----- */
    /* Struct: { type, location, fields } — 2=fields; each field: { name, value } */
    if (ci == IR_Struct) {
        EastValue *fields = get_field_idx(s, 2);
        size_t n = (fields && fields->kind == EAST_VAL_ARRAY) ? fields->data.array.len : 0;
        char **names = east_calloc_array(n, sizeof(char *));
        IRNode **values = east_calloc_array(n, sizeof(IRNode *));
        if (!names || !values) {
            conv_fail(cv, IR_CONV_NO_MEMORY);
            free(names);
            free(values);
            goto cleanup;
        }
        for (size_t i = 0; i < n; i++) {
            EastValue *f = fields->data.array.items[i];
            names[i] = conv_strdup(cv, get_str_idx(f, SF_NAME));
            values[i] = convert_ir(cv, east_struct_get_field_idx(f, SF_VALUE));
        }
        result = with_loc(ir_struct(type, names, values, n), s);
        free_temp_nodes(values, n);
        for (size_t i = 0; i < n; i++)
            free(names[i]);
        free(names);
        goto cleanup;
    }

    /* ----- GetField ----- */
    /* GetField: { type, location, field, struct } — 2=field, 3=struct */
    if (ci == IR_GetField) {
        IRNode *expr = convert_ir(cv, get_field_idx(s, 3));
        const char *field_name = get_str_idx(s, 2);
        result = with_loc(ir_get_field(type, expr, field_name), s);
        ir_node_release(expr);
        goto cleanup;
    }

    /* ----- Variant ----- */
    /* Variant: { type, location, case, value } — 2=case, 3=value */
    if (ci == IR_Variant) {
        const char *case_name = get_str_idx(s, 2);
        IRNode *val = convert_ir(cv, get_field_idx(s, 3));
        result = with_loc(ir_variant(type, case_name, val), s);
        ir_node_release(val);
        goto cleanup;
    }

    /* ----- WrapRecursive ----- */
    /* WrapRecursive: { type, location, value } — 2=value */
    if (ci == IR_WrapRecursive) {
        IRNode *val = convert_ir(cv, get_field_idx(s, 2));
        result = with_loc(ir_wrap_recursive(type, val), s);
        ir_node_release(val);
        goto cleanup;
    }

    /* ----- UnwrapRecursive ----- */
    /* UnwrapRecursive: { type, location, value } — 2=value */
    if (ci == IR_UnwrapRecursive) {
        IRNode *val = convert_ir(cv, get_field_idx(s, 2));
        result = with_loc(ir_unwrap_recursive(type, val), s);
        ir_node_release(val);
        goto cleanup;
    }

    /* ----- NewMatrix ----- */
    /* NewMatrix: { type, location, values, rows, cols } — 2=values, 3=rows, 4=cols */
    if (ci == IR_NewMatrix) {
        EastValue *values = get_field_idx(s, 2);
        EastValue *rows_val = get_field_idx(s, 3);
        EastValue *cols_val = get_field_idx(s, 4);
        int64_t rows =
            (rows_val && rows_val->kind == EAST_VAL_INTEGER) ? rows_val->data.integer : 0;
        int64_t cols =
            (cols_val && cols_val->kind == EAST_VAL_INTEGER) ? cols_val->data.integer : 0;
        size_t count = values && values->kind == EAST_VAL_ARRAY ? values->data.array.len : 0;
        /* The evaluator stores item i at element i of a rows x cols buffer:
         * a matrix literal holds exactly rows * cols items, in TypeScript's
         * words when it does not, and no dimension below zero. Checked before
         * any item is converted. */
        size_t cells;
        if (rows < 0 || cols < 0 || !east_size_mul((size_t)rows, (size_t)cols, &cells) ||
            cells != count) {
            char *why = rows < 0 || cols < 0
                            ? east_strfmt("Matrix shape %" PRId64 "\xc3\x97%" PRId64
                                          " has a negative dimension",
                                          rows, cols)
                            : east_strfmt("Matrix data length %zu does not match shape %" PRId64
                                          "\xc3\x97%" PRId64,
                                          count, rows, cols);
            conv_fail(cv, why ? why : "a matrix literal does not hold rows x cols items");
            free(why);
            goto cleanup;
        }
        size_t n;
        IRNode **items = convert_ir_array(cv, values, &n);
        result = with_loc(ir_new_matrix(type, items, n, (size_t)rows, (size_t)cols), s);
        free_temp_nodes(items, n);
        goto cleanup;
    }

    fprintf(stderr, "WARNING: Unknown IR node type: %s\n", tag);
    result = ir_value(type, east_null());

cleanup:
    /* A node that could not be built fails the program; a reason posted by
     * whatever failed first stands. */
    if (!result) conv_fail(cv, IR_CONV_NO_MEMORY);
    east_type_release(type);
    return result;
}


/* EAST_C_NO_SLOT_RESOLVE=1 skips static name resolution, so every variable
 * reads by name — the oracle the resolved path is checked against. */
static bool slot_resolution_disabled(void)
{
    const char *env = getenv("EAST_C_NO_SLOT_RESOLVE");
    return env && env[0] && !(env[0] == '0' && env[1] == '\0');
}

IRNode *east_ir_from_value(EastValue *value)
{
    IRConv cv = {.types = NULL, .len = 0, .cap = 0, .failed = false};
    IRNode *result = convert_ir(&cv, value);
    free(cv.types);
    if (cv.failed) {
        /* Refused, or a part could not be had: the reason stays posted. */
        ir_node_release(result);
        return NULL;
    }
    if (result && !slot_resolution_disabled()) ir_resolve_scopes(result);
    return result;
}

const EastLocation *east_source_map_resolve(const EastSourceMap *sm, int64_t loc_id,
                                            size_t *out_count)
{
    if (!sm || loc_id <= 0 || (size_t)loc_id >= sm->num_stacks) {
        if (out_count) *out_count = 0;
        return NULL;
    }
    if (out_count) *out_count = sm->stack_counts[loc_id];
    return sm->stacks[loc_id];
}

void east_source_map_free(EastSourceMap *sm)
{
    if (!sm) return;
    for (size_t i = 0; i < sm->num_stacks; i++) {
        if (sm->stacks[i]) {
            for (size_t j = 0; j < sm->stack_counts[i]; j++) {
                free(sm->stacks[i][j].filename);
            }
            free(sm->stacks[i]);
        }
    }
    free(sm->stacks);
    free(sm->stack_counts);
    sm->stacks = NULL;
    sm->stack_counts = NULL;
    sm->num_stacks = 0;
}
