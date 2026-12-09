#include "east/ir.h"
#include "east/checked.h"
#include "east/env.h" /* sizeof(Environment), which bounds a scope's cells */
#include "east/hashmap.h"

#include <stdlib.h>
#include <string.h>

/* ------------------------------------------------------------------ */
/*  Internal helpers                                                    */
/* ------------------------------------------------------------------ */

/* Every builder below fails as a whole: when a copy it makes cannot be had
 * it releases what it built and returns NULL, and it sets a count only once
 * the array the count describes is in hand — so no node ever holds a count
 * without its array, which every walk of the tree indexes unchecked. */

static IRNode *ir_alloc(IRNodeKind kind, EastType *type)
{
    IRNode *node = calloc(1, sizeof(IRNode));
    if (!node) return NULL;
    node->kind = kind;
    node->ref_count = 1;
    node->type = type;
    if (type) east_type_retain(type);
    return node;
}

/* Drops a node a builder could not complete. */
static IRNode *ir_abandon(IRNode *node)
{
    ir_node_release(node);
    return NULL;
}

/* A copy of `s`, or NULL for NULL; *failed set when a copy cannot be had. */
static char *ir_strdup(const char *s, bool *failed)
{
    if (!s) return NULL;
    char *copy = strdup(s);
    if (!copy) *failed = true;
    return copy;
}

static IRVariable ir_variable_dup(const IRVariable *src, bool *failed)
{
    IRVariable v;
    v.name = ir_strdup(src->name, failed);
    v.mutable = src->mutable;
    v.captured = src->captured;
    v.loc_id = src->loc_id;
    return v;
}

static void ir_variable_free(IRVariable *v)
{
    free(v->name);
    v->name = NULL;
}

static void ir_label_free(IRLabel *l)
{
    free(l->name);
    l->name = NULL;
}

/* Duplicate an array of IRVariable structs (deep-copies names). NULL for
 * none, and NULL when a copy cannot be had — which the builders tell apart
 * by the count they were given. */
static IRVariable *ir_variables_dup(const IRVariable *src, size_t count)
{
    if (count == 0 || !src) return NULL;
    IRVariable *dst = east_alloc_array(count, sizeof(IRVariable));
    if (!dst) return NULL;
    bool failed = false;
    for (size_t i = 0; i < count; i++) {
        dst[i] = ir_variable_dup(&src[i], &failed);
        if (failed) {
            for (size_t j = 0; j <= i; j++)
                free(dst[j].name);
            free(dst);
            return NULL;
        }
    }
    return dst;
}

/* Duplicate an array of IRNode pointers, retaining each. NULL for none, and
 * NULL when the array cannot be had. */
static IRNode **ir_nodes_dup(IRNode **src, size_t count)
{
    if (count == 0 || !src) return NULL;
    IRNode **dst = east_alloc_array(count, sizeof(IRNode *));
    if (!dst) return NULL;
    for (size_t i = 0; i < count; i++) {
        dst[i] = src[i];
        if (dst[i]) ir_node_retain(dst[i]);
    }
    return dst;
}

/* Duplicate an array of EastType pointers, retaining each. NULL for none,
 * and NULL when the array cannot be had. */
static EastType **ir_types_dup(EastType **src, size_t count)
{
    if (count == 0 || !src) return NULL;
    EastType **dst = east_alloc_array(count, sizeof(EastType *));
    if (!dst) return NULL;
    for (size_t i = 0; i < count; i++) {
        dst[i] = src[i];
        if (dst[i]) east_type_retain(dst[i]);
    }
    return dst;
}

/* ------------------------------------------------------------------ */
/*  Scope descriptors                                                   */
/* ------------------------------------------------------------------ */

IRScope *ir_scope_new(void)
{
    IRScope *s = calloc(1, sizeof(IRScope));
    if (s) s->ref_count = 1;
    return s;
}

/* The most cells a scope holds: a frame made from it (env_new_scoped) is
 * sized as its header and one cell per name, and that size must fit a size_t.
 * Held here, once per name when the program is resolved, so making a frame —
 * once per call and per loop pass — computes the size unchecked. */
#define IR_SCOPE_CELLS_MAX ((SIZE_MAX - sizeof(Environment)) / sizeof(EastValue *))

size_t ir_scope_push(IRScope *s, const char *name)
{
    if (s->count >= IR_SCOPE_CELLS_MAX) return SIZE_MAX;
    void *names = s->names;
    size_t cap = s->cap;
    if (!east_grow(&names, &cap, s->count < 4 ? 4 : s->count + 1, sizeof(char *))) return SIZE_MAX;
    s->names = names;
    s->cap = cap;
    /* A name that cannot be copied takes no cell: the scope stays as it was. */
    char *copy = strdup(name ? name : "");
    if (!copy) return SIZE_MAX;
    s->names[s->count] = copy;
    return s->count++;
}

size_t ir_scope_find(const IRScope *s, const char *name)
{
    if (!s || !name) return SIZE_MAX;
    /* From the last binding: a repeated name's later cell is the live one,
     * matching a by-name set that overwrote the earlier binding. */
    for (size_t i = s->count; i > 0; i--)
        if (strcmp(s->names[i - 1], name) == 0) return i - 1;
    return SIZE_MAX;
}

size_t ir_scope_bind(IRScope *s, const char *name)
{
    size_t i = ir_scope_find(s, name);
    return i != SIZE_MAX ? i : ir_scope_push(s, name);
}

void ir_scope_retain(IRScope *s)
{
    if (s) __atomic_add_fetch(&s->ref_count, 1, __ATOMIC_RELAXED);
}

void ir_scope_release(IRScope *s)
{
    if (!s) return;
    if (__atomic_sub_fetch(&s->ref_count, 1, __ATOMIC_ACQ_REL) > 0) return;
    for (size_t i = 0; i < s->count; i++)
        free(s->names[i]);
    free(s->names);
    free(s);
}

/* ------------------------------------------------------------------ */
/*  Builder functions                                                   */
/* ------------------------------------------------------------------ */

IRNode *ir_value(EastType *type, EastValue *value)
{
    IRNode *n = ir_alloc(IR_VALUE, type);
    if (!n) return NULL;
    n->data.value.value = value;
    if (value) east_value_retain(value);
    return n;
}

IRNode *ir_variable(EastType *type, const char *name, bool mutable, bool captured)
{
    IRNode *n = ir_alloc(IR_VARIABLE, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.variable.name = ir_strdup(name, &failed);
    n->data.variable.mutable = mutable;
    n->data.variable.captured = captured;
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_let(EastType *type, const char *var_name, bool mutable, bool captured, IRNode *value)
{
    IRNode *n = ir_alloc(IR_LET, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.let.var.name = ir_strdup(var_name, &failed);
    n->data.let.var.mutable = mutable;
    n->data.let.var.captured = captured;
    n->data.let.value = value;
    if (value) ir_node_retain(value);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_assign(EastType *type, const char *name, IRNode *value)
{
    IRNode *n = ir_alloc(IR_ASSIGN, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.assign.var.name = ir_strdup(name, &failed);
    /* mutable/captured unused for Assign targets; calloc leaves them false */
    n->data.assign.value = value;
    if (value) ir_node_retain(value);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_block(EastType *type, IRNode **stmts, size_t num_stmts)
{
    IRNode *n = ir_alloc(IR_BLOCK, type);
    if (!n) return NULL;
    n->data.block.stmts = ir_nodes_dup(stmts, num_stmts);
    if (num_stmts > 0 && !n->data.block.stmts) return ir_abandon(n);
    n->data.block.num_stmts = num_stmts;
    return n;
}

IRNode *ir_if_else(EastType *type, IRNode *cond, IRNode *then_b, IRNode *else_b)
{
    IRNode *n = ir_alloc(IR_IF_ELSE, type);
    if (!n) return NULL;
    n->data.if_else.cond = cond;
    if (cond) ir_node_retain(cond);
    n->data.if_else.then_branch = then_b;
    if (then_b) ir_node_retain(then_b);
    n->data.if_else.else_branch = else_b;
    if (else_b) ir_node_retain(else_b);
    return n;
}

IRNode *ir_match(EastType *type, IRNode *expr, IRMatchCase *cases, size_t num_cases)
{
    IRNode *n = ir_alloc(IR_MATCH, type);
    if (!n) return NULL;
    n->data.match.expr = expr;
    if (expr) ir_node_retain(expr);
    n->data.match.cases = NULL;
    if (num_cases == 0 || !cases) return n;
    IRMatchCase *copies = east_calloc_array(num_cases, sizeof(IRMatchCase));
    if (!copies) return ir_abandon(n);
    /* Each case is whole before the count covers it, so a release of the
     * node frees exactly the cases copied. */
    n->data.match.cases = copies;
    for (size_t i = 0; i < num_cases; i++) {
        bool failed = false;
        copies[i].case_name = ir_strdup(cases[i].case_name, &failed);
        copies[i].bind = ir_variable_dup(&cases[i].bind, &failed);
        copies[i].body = cases[i].body;
        if (cases[i].body) ir_node_retain(cases[i].body);
        n->data.match.num_cases = i + 1;
        if (failed) return ir_abandon(n);
    }
    return n;
}

IRNode *ir_while(EastType *type, IRNode *cond, IRNode *body, const char *label)
{
    IRNode *n = ir_alloc(IR_WHILE, type);
    if (!n) return NULL;
    n->data.while_.cond = cond;
    if (cond) ir_node_retain(cond);
    n->data.while_.body = body;
    if (body) ir_node_retain(body);
    bool failed = false;
    n->data.while_.label.name = ir_strdup(label, &failed);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_for_array(EastType *type, const char *var, const char *idx, IRNode *array, IRNode *body,
                     const char *label)
{
    IRNode *n = ir_alloc(IR_FOR_ARRAY, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.for_array.var.name = ir_strdup(var, &failed);
    n->data.for_array.index_var.name = ir_strdup(idx, &failed);
    n->data.for_array.array = array;
    if (array) ir_node_retain(array);
    n->data.for_array.body = body;
    if (body) ir_node_retain(body);
    n->data.for_array.label.name = ir_strdup(label, &failed);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_for_set(EastType *type, const char *var, IRNode *set, IRNode *body, const char *label)
{
    IRNode *n = ir_alloc(IR_FOR_SET, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.for_set.var.name = ir_strdup(var, &failed);
    n->data.for_set.set = set;
    if (set) ir_node_retain(set);
    n->data.for_set.body = body;
    if (body) ir_node_retain(body);
    n->data.for_set.label.name = ir_strdup(label, &failed);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_for_dict(EastType *type, const char *key, const char *val, IRNode *dict, IRNode *body,
                    const char *label)
{
    IRNode *n = ir_alloc(IR_FOR_DICT, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.for_dict.key.name = ir_strdup(key, &failed);
    n->data.for_dict.val.name = ir_strdup(val, &failed);
    n->data.for_dict.dict = dict;
    if (dict) ir_node_retain(dict);
    n->data.for_dict.body = body;
    if (body) ir_node_retain(body);
    n->data.for_dict.label.name = ir_strdup(label, &failed);
    return failed ? ir_abandon(n) : n;
}

static IRNode *ir_function_impl(IRNodeKind kind, EastType *type, IRVariable *captures,
                                size_t num_captures, IRVariable *params, size_t num_params,
                                IRNode *body)
{
    IRNode *n = ir_alloc(kind, type);
    if (!n) return NULL;
    n->data.function.body = body;
    if (body) ir_node_retain(body);
    n->data.function.captures = ir_variables_dup(captures, num_captures);
    if (num_captures > 0 && !n->data.function.captures) return ir_abandon(n);
    n->data.function.num_captures = num_captures;
    n->data.function.params = ir_variables_dup(params, num_params);
    if (num_params > 0 && !n->data.function.params) return ir_abandon(n);
    n->data.function.num_params = num_params;
    return n;
}

IRNode *ir_function(EastType *type, IRVariable *captures, size_t num_captures, IRVariable *params,
                    size_t num_params, IRNode *body)
{
    return ir_function_impl(IR_FUNCTION, type, captures, num_captures, params, num_params, body);
}

IRNode *ir_async_function(EastType *type, IRVariable *captures, size_t num_captures,
                          IRVariable *params, size_t num_params, IRNode *body)
{
    return ir_function_impl(IR_ASYNC_FUNCTION, type, captures, num_captures, params, num_params,
                            body);
}

static IRNode *ir_call_impl(IRNodeKind kind, EastType *type, IRNode *func, IRNode **args,
                            size_t num_args)
{
    IRNode *n = ir_alloc(kind, type);
    if (!n) return NULL;
    n->data.call.func = func;
    if (func) ir_node_retain(func);
    n->data.call.args = ir_nodes_dup(args, num_args);
    if (num_args > 0 && !n->data.call.args) return ir_abandon(n);
    n->data.call.num_args = num_args;
    return n;
}

IRNode *ir_call(EastType *type, IRNode *func, IRNode **args, size_t num_args)
{
    return ir_call_impl(IR_CALL, type, func, args, num_args);
}

IRNode *ir_call_async(EastType *type, IRNode *func, IRNode **args, size_t num_args)
{
    return ir_call_impl(IR_CALL_ASYNC, type, func, args, num_args);
}

IRNode *ir_platform(EastType *type, const char *name, EastType **type_params, size_t num_tp,
                    IRNode **args, size_t num_args, bool is_async, bool optional)
{
    IRNode *n = ir_alloc(IR_PLATFORM, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.platform.name = ir_strdup(name, &failed);
    if (failed) return ir_abandon(n);
    n->data.platform.name_hash = hashmap_hash(name);
    n->data.platform.is_async = is_async;
    n->data.platform.optional = optional;
    n->data.platform.type_params = ir_types_dup(type_params, num_tp);
    if (num_tp > 0 && !n->data.platform.type_params) return ir_abandon(n);
    n->data.platform.num_type_params = num_tp;
    n->data.platform.args = ir_nodes_dup(args, num_args);
    if (num_args > 0 && !n->data.platform.args) return ir_abandon(n);
    n->data.platform.num_args = num_args;
    return n;
}

IRNode *ir_builtin(EastType *type, const char *name, EastType **type_params, size_t num_tp,
                   IRNode **args, size_t num_args)
{
    IRNode *n = ir_alloc(IR_BUILTIN, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.builtin.name = ir_strdup(name, &failed);
    if (failed) return ir_abandon(n);
    n->data.builtin.name_hash = hashmap_hash(name);
    n->data.builtin.type_params = ir_types_dup(type_params, num_tp);
    if (num_tp > 0 && !n->data.builtin.type_params) return ir_abandon(n);
    n->data.builtin.num_type_params = num_tp;
    n->data.builtin.args = ir_nodes_dup(args, num_args);
    if (num_args > 0 && !n->data.builtin.args) return ir_abandon(n);
    n->data.builtin.num_args = num_args;
    return n;
}

IRNode *ir_return(EastType *type, IRNode *value)
{
    IRNode *n = ir_alloc(IR_RETURN, type);
    if (!n) return NULL;
    n->data.return_.value = value;
    if (value) ir_node_retain(value);
    return n;
}

IRNode *ir_break(const char *label)
{
    IRNode *n = ir_alloc(IR_BREAK, NULL);
    if (!n) return NULL;
    bool failed = false;
    n->data.loop_ctrl.label.name = ir_strdup(label, &failed);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_continue(const char *label)
{
    IRNode *n = ir_alloc(IR_CONTINUE, NULL);
    if (!n) return NULL;
    bool failed = false;
    n->data.loop_ctrl.label.name = ir_strdup(label, &failed);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_error(EastType *type, IRNode *message)
{
    IRNode *n = ir_alloc(IR_ERROR, type);
    if (!n) return NULL;
    n->data.error.message = message;
    if (message) ir_node_retain(message);
    return n;
}

IRNode *ir_try_catch(EastType *type, IRNode *try_body, const char *message_var,
                     const char *stack_var, IRNode *catch_body, IRNode *finally_body)
{
    IRNode *n = ir_alloc(IR_TRY_CATCH, type);
    if (!n) return NULL;
    n->data.try_catch.try_body = try_body;
    if (try_body) ir_node_retain(try_body);
    bool failed = false;
    n->data.try_catch.message_var.name = ir_strdup(message_var, &failed);
    n->data.try_catch.stack_var.name = ir_strdup(stack_var, &failed);
    n->data.try_catch.catch_body = catch_body;
    if (catch_body) ir_node_retain(catch_body);
    n->data.try_catch.finally_body = finally_body;
    if (finally_body) ir_node_retain(finally_body);
    return failed ? ir_abandon(n) : n;
}

static IRNode *ir_new_collection_impl(IRNodeKind kind, EastType *type, IRNode **items,
                                      size_t num_items)
{
    IRNode *n = ir_alloc(kind, type);
    if (!n) return NULL;
    n->data.new_collection.items = ir_nodes_dup(items, num_items);
    if (num_items > 0 && !n->data.new_collection.items) return ir_abandon(n);
    n->data.new_collection.num_items = num_items;
    return n;
}

IRNode *ir_new_array(EastType *type, IRNode **items, size_t num_items)
{
    return ir_new_collection_impl(IR_NEW_ARRAY, type, items, num_items);
}

IRNode *ir_new_set(EastType *type, IRNode **items, size_t num_items)
{
    return ir_new_collection_impl(IR_NEW_SET, type, items, num_items);
}

IRNode *ir_new_dict(EastType *type, IRNode **keys, IRNode **values, size_t num_pairs)
{
    IRNode *n = ir_alloc(IR_NEW_DICT, type);
    if (!n) return NULL;
    IRNode **key_copies = ir_nodes_dup(keys, num_pairs);
    IRNode **value_copies = ir_nodes_dup(values, num_pairs);
    if (num_pairs > 0 && (!key_copies || !value_copies)) {
        /* Neither array is the node's yet: give back what each retained. */
        for (size_t i = 0; key_copies && i < num_pairs; i++)
            ir_node_release(key_copies[i]);
        for (size_t i = 0; value_copies && i < num_pairs; i++)
            ir_node_release(value_copies[i]);
        free(key_copies);
        free(value_copies);
        return ir_abandon(n);
    }
    n->data.new_dict.keys = key_copies;
    n->data.new_dict.values = value_copies;
    n->data.new_dict.num_pairs = num_pairs;
    return n;
}

IRNode *ir_new_ref(EastType *type, IRNode *value)
{
    IRNode *n = ir_alloc(IR_NEW_REF, type);
    if (!n) return NULL;
    n->data.new_ref.value = value;
    if (value) ir_node_retain(value);
    return n;
}

IRNode *ir_new_vector(EastType *type, IRNode **items, size_t num_items)
{
    IRNode *n = ir_alloc(IR_NEW_VECTOR, type);
    if (!n) return NULL;
    n->data.new_vector.items = ir_nodes_dup(items, num_items);
    if (num_items > 0 && !n->data.new_vector.items) return ir_abandon(n);
    n->data.new_vector.num_items = num_items;
    return n;
}

IRNode *ir_new_matrix(EastType *type, IRNode **items, size_t num_items, size_t rows, size_t cols)
{
    /* The evaluator stores item i at element i of a rows x cols buffer, so a
     * node holds exactly rows * cols items; any other count is refused here,
     * as the IR decoder refuses it. */
    size_t cells;
    if (!east_size_mul(rows, cols, &cells) || cells != num_items) return NULL;
    IRNode *n = ir_alloc(IR_NEW_MATRIX, type);
    if (!n) return NULL;
    n->data.new_matrix.items = ir_nodes_dup(items, num_items);
    if (num_items > 0 && !n->data.new_matrix.items) return ir_abandon(n);
    n->data.new_matrix.num_items = num_items;
    n->data.new_matrix.rows = rows;
    n->data.new_matrix.cols = cols;
    return n;
}

IRNode *ir_struct(EastType *type, char **field_names, IRNode **field_values, size_t num_fields)
{
    IRNode *n = ir_alloc(IR_STRUCT, type);
    if (!n) return NULL;
    n->data.struct_.field_names = NULL;
    n->data.struct_.field_values = NULL;
    if (num_fields == 0) return n;
    char **names = east_calloc_array(num_fields, sizeof(char *));
    IRNode **values = ir_nodes_dup(field_values, num_fields);
    bool failed = !names || !values;
    for (size_t i = 0; !failed && i < num_fields; i++)
        names[i] = ir_strdup(field_names[i], &failed);
    if (failed) {
        /* Neither array is the node's yet: give back what was copied. */
        for (size_t i = 0; names && i < num_fields; i++)
            free(names[i]);
        for (size_t i = 0; values && i < num_fields; i++)
            ir_node_release(values[i]);
        free(names);
        free(values);
        return ir_abandon(n);
    }
    n->data.struct_.field_names = names;
    n->data.struct_.field_values = values;
    n->data.struct_.num_fields = num_fields;
    return n;
}

IRNode *ir_get_field(EastType *type, IRNode *expr, const char *field_name)
{
    IRNode *n = ir_alloc(IR_GET_FIELD, type);
    if (!n) return NULL;
    n->data.get_field.expr = expr;
    if (expr) ir_node_retain(expr);
    bool failed = false;
    n->data.get_field.field_name = ir_strdup(field_name, &failed);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_variant(EastType *type, const char *case_name, IRNode *value)
{
    IRNode *n = ir_alloc(IR_VARIANT, type);
    if (!n) return NULL;
    bool failed = false;
    n->data.variant.case_name = ir_strdup(case_name, &failed);
    n->data.variant.value = value;
    if (value) ir_node_retain(value);
    return failed ? ir_abandon(n) : n;
}

IRNode *ir_wrap_recursive(EastType *type, IRNode *value)
{
    IRNode *n = ir_alloc(IR_WRAP_RECURSIVE, type);
    if (!n) return NULL;
    n->data.recursive.value = value;
    if (value) ir_node_retain(value);
    return n;
}

IRNode *ir_unwrap_recursive(EastType *type, IRNode *value)
{
    IRNode *n = ir_alloc(IR_UNWRAP_RECURSIVE, type);
    if (!n) return NULL;
    n->data.recursive.value = value;
    if (value) ir_node_retain(value);
    return n;
}

/* ------------------------------------------------------------------ */
/*  Location management                                                 */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/*  Ref counting                                                        */
/* ------------------------------------------------------------------ */

void ir_node_retain(IRNode *node)
{
    if (node) __atomic_add_fetch(&node->ref_count, 1, __ATOMIC_RELAXED);
}

void ir_node_release(IRNode *node)
{
    if (!node) return;
    if (__atomic_sub_fetch(&node->ref_count, 1, __ATOMIC_ACQ_REL) > 0) return;

    /* Release the node type. */
    if (node->type) {
        east_type_release(node->type);
    }

    /* Release kind-specific data. */
    switch (node->kind) {
    case IR_VALUE:
        if (node->data.value.value) east_value_release(node->data.value.value);
        break;

    case IR_VARIABLE:
        free(node->data.variable.name);
        ir_scope_release(node->data.variable.scope);
        break;

    case IR_LET:
        ir_variable_free(&node->data.let.var);
        ir_node_release(node->data.let.value);
        ir_scope_release(node->data.let.scope);
        break;

    case IR_ASSIGN:
        ir_variable_free(&node->data.assign.var);
        ir_node_release(node->data.assign.value);
        ir_scope_release(node->data.assign.scope);
        break;

    case IR_BLOCK:
        for (size_t i = 0; i < node->data.block.num_stmts; i++) {
            ir_node_release(node->data.block.stmts[i]);
        }
        free(node->data.block.stmts);
        ir_scope_release(node->data.block.scope);
        break;

    case IR_IF_ELSE:
        ir_node_release(node->data.if_else.cond);
        ir_node_release(node->data.if_else.then_branch);
        ir_node_release(node->data.if_else.else_branch);
        break;

    case IR_MATCH:
        ir_node_release(node->data.match.expr);
        for (size_t i = 0; i < node->data.match.num_cases; i++) {
            free(node->data.match.cases[i].case_name);
            ir_variable_free(&node->data.match.cases[i].bind);
            ir_node_release(node->data.match.cases[i].body);
            ir_scope_release(node->data.match.cases[i].scope);
        }
        free(node->data.match.cases);
        break;

    case IR_WHILE:
        ir_node_release(node->data.while_.cond);
        ir_node_release(node->data.while_.body);
        ir_label_free(&node->data.while_.label);
        break;

    case IR_FOR_ARRAY:
        ir_variable_free(&node->data.for_array.var);
        ir_variable_free(&node->data.for_array.index_var);
        ir_node_release(node->data.for_array.array);
        ir_node_release(node->data.for_array.body);
        ir_label_free(&node->data.for_array.label);
        ir_scope_release(node->data.for_array.scope);
        break;

    case IR_FOR_SET:
        ir_variable_free(&node->data.for_set.var);
        ir_node_release(node->data.for_set.set);
        ir_node_release(node->data.for_set.body);
        ir_label_free(&node->data.for_set.label);
        ir_scope_release(node->data.for_set.scope);
        break;

    case IR_FOR_DICT:
        ir_variable_free(&node->data.for_dict.key);
        ir_variable_free(&node->data.for_dict.val);
        ir_node_release(node->data.for_dict.dict);
        ir_node_release(node->data.for_dict.body);
        ir_label_free(&node->data.for_dict.label);
        ir_scope_release(node->data.for_dict.scope);
        break;

    case IR_FUNCTION:
    case IR_ASYNC_FUNCTION:
        for (size_t i = 0; i < node->data.function.num_captures; i++) {
            ir_variable_free(&node->data.function.captures[i]);
        }
        free(node->data.function.captures);
        if (node->data.function.capture_types) {
            for (size_t i = 0; i < node->data.function.num_captures; i++) {
                if (node->data.function.capture_types[i])
                    east_type_release(node->data.function.capture_types[i]);
            }
            free(node->data.function.capture_types);
        }
        for (size_t i = 0; i < node->data.function.num_params; i++) {
            ir_variable_free(&node->data.function.params[i]);
        }
        free(node->data.function.params);
        ir_node_release(node->data.function.body);
        if (node->data.function.source_ir) {
            east_value_release(node->data.function.source_ir);
        }
        ir_scope_release(node->data.function.scope);
        free(node->data.function.name);
        break;

    case IR_CALL:
    case IR_CALL_ASYNC:
        ir_node_release(node->data.call.func);
        for (size_t i = 0; i < node->data.call.num_args; i++) {
            ir_node_release(node->data.call.args[i]);
        }
        free(node->data.call.args);
        break;

    case IR_PLATFORM:
        free(node->data.platform.name);
        for (size_t i = 0; i < node->data.platform.num_type_params; i++) {
            east_type_release(node->data.platform.type_params[i]);
        }
        free(node->data.platform.type_params);
        for (size_t i = 0; i < node->data.platform.num_args; i++) {
            ir_node_release(node->data.platform.args[i]);
        }
        free(node->data.platform.args);
        break;

    case IR_BUILTIN:
        free(node->data.builtin.name);
        for (size_t i = 0; i < node->data.builtin.num_type_params; i++) {
            east_type_release(node->data.builtin.type_params[i]);
        }
        free(node->data.builtin.type_params);
        for (size_t i = 0; i < node->data.builtin.num_args; i++) {
            ir_node_release(node->data.builtin.args[i]);
        }
        free(node->data.builtin.args);
        break;

    case IR_RETURN:
        ir_node_release(node->data.return_.value);
        break;

    case IR_BREAK:
    case IR_CONTINUE:
        ir_label_free(&node->data.loop_ctrl.label);
        break;

    case IR_ERROR:
        ir_node_release(node->data.error.message);
        break;

    case IR_TRY_CATCH:
        ir_node_release(node->data.try_catch.try_body);
        ir_variable_free(&node->data.try_catch.message_var);
        ir_variable_free(&node->data.try_catch.stack_var);
        ir_node_release(node->data.try_catch.catch_body);
        ir_node_release(node->data.try_catch.finally_body);
        ir_scope_release(node->data.try_catch.scope);
        break;

    case IR_NEW_ARRAY:
    case IR_NEW_SET:
        for (size_t i = 0; i < node->data.new_collection.num_items; i++) {
            ir_node_release(node->data.new_collection.items[i]);
        }
        free(node->data.new_collection.items);
        break;

    case IR_NEW_DICT:
        for (size_t i = 0; i < node->data.new_dict.num_pairs; i++) {
            ir_node_release(node->data.new_dict.keys[i]);
            ir_node_release(node->data.new_dict.values[i]);
        }
        free(node->data.new_dict.keys);
        free(node->data.new_dict.values);
        break;

    case IR_NEW_REF:
        ir_node_release(node->data.new_ref.value);
        break;

    case IR_NEW_VECTOR:
        for (size_t i = 0; i < node->data.new_vector.num_items; i++) {
            ir_node_release(node->data.new_vector.items[i]);
        }
        free(node->data.new_vector.items);
        break;

    case IR_NEW_MATRIX:
        for (size_t i = 0; i < node->data.new_matrix.num_items; i++) {
            ir_node_release(node->data.new_matrix.items[i]);
        }
        free(node->data.new_matrix.items);
        break;

    case IR_STRUCT:
        for (size_t i = 0; i < node->data.struct_.num_fields; i++) {
            free(node->data.struct_.field_names[i]);
            ir_node_release(node->data.struct_.field_values[i]);
        }
        free(node->data.struct_.field_names);
        free(node->data.struct_.field_values);
        break;

    case IR_GET_FIELD:
        ir_node_release(node->data.get_field.expr);
        free(node->data.get_field.field_name);
        break;

    case IR_VARIANT:
        free(node->data.variant.case_name);
        ir_node_release(node->data.variant.value);
        break;

    case IR_WRAP_RECURSIVE:
    case IR_UNWRAP_RECURSIVE:
        ir_node_release(node->data.recursive.value);
        break;
    }

    free(node);
}
