/*
 * Static name resolution.
 *
 * Walks an IR tree once, after construction, with a compile-time chain of the
 * scopes the evaluator will open at run time, and annotates every Variable,
 * Let and Assign with the frame and cell its name binds to. The chain
 * mirrors the analyzer's rules and the evaluator's frames exactly: a Block
 * opens a frame only when it holds a direct Let; a Let binds sequentially
 * into the innermost open frame (a second Let of one name reuses the cell);
 * IfElse and While bind nothing; the For loops, a Match case and a catch
 * body open a frame with their binders; a Function body's frame holds its
 * params and sits on the definition-site chain, which is what a closure
 * captures. A function no read inside passes — its body reads nothing it
 * does not bind — is closed: its closures capture no frame at all.
 *
 * A name not found in the chain — a capture of a decoded closure, a value
 * bound from outside by name — stays unresolved and reads by name at run
 * time. The evaluator verifies a resolved read against the live frame
 * (scope identity, bound cell) and falls back to the name walk on any
 * mismatch, so resolution only ever shortens a lookup, never changes it.
 *
 * A scope that cannot be had whole — out of memory for it or for a cell —
 * is left off its node: the evaluator then builds that frame unscoped and
 * binds it by name, and the chain still counts the frame, with no scope, so
 * nothing below resolves into it and every read through it takes the name
 * walk. Every slot the resolver hands out is a cell its scope holds, which is
 * what lets the evaluator bind a cell unchecked (env_bind_slot).
 */
#include "east/ir.h"

#include <stdlib.h>
#include <string.h>

typedef struct RChain {
    IRScope *scope; /* NULL for a frame built unscoped: it binds by name */
    struct RChain *parent;
    IRNode *fn; /* the Function whose call frame `scope` is, else NULL */
} RChain;

static void resolve(IRNode *node, RChain *chain);

/* Whether a cell index can be an annotation's slot: UINT32_MAX is the slot an
 * unnamed catch variable takes. */
static inline bool slot_fits(size_t slot)
{
    return slot < UINT32_MAX;
}

/* Appends `name` to *scope as a new cell, its slot returned. A scope that
 * cannot take it is released and *scope left NULL, so the frame is built
 * unscoped. UINT32_MAX when there is no scope. */
static uint32_t push_cell(IRScope **scope, const char *name)
{
    if (!*scope) return UINT32_MAX;
    size_t slot = ir_scope_push(*scope, name);
    if (!slot_fits(slot)) {
        ir_scope_release(*scope);
        *scope = NULL;
        return UINT32_MAX;
    }
    return (uint32_t)slot;
}

/* Where `name` is bound in the chain, if anywhere: (hops, slot) into
 * `scope`, which the annotation retains. A function whose call frame the
 * search passes reads the name from outside itself, so is not closed — and
 * a name found nowhere passes every one. */
static void lookup(const char *name, RChain *chain, IRScope **scope_out, uint32_t *hops_out,
                   uint32_t *slot_out)
{
    uint32_t hops = 0;
    for (RChain *c = chain; c; c = c->parent, hops++) {
        size_t i = ir_scope_find(c->scope, name);
        if (!slot_fits(i)) {
            if (c->fn) c->fn->data.function.closed = false;
            continue;
        }
        ir_scope_retain(c->scope);
        *scope_out = c->scope;
        *hops_out = hops;
        *slot_out = (uint32_t)i;
        return;
    }
}

static void resolve_all(IRNode **nodes, size_t n, RChain *chain)
{
    for (size_t i = 0; i < n; i++)
        resolve(nodes[i], chain);
}

static void resolve(IRNode *node, RChain *chain)
{
    if (!node) return;

    switch (node->kind) {
    case IR_VALUE:
    case IR_BREAK:
    case IR_CONTINUE:
        return;

    case IR_VARIABLE:
        lookup(node->data.variable.name, chain, &node->data.variable.scope,
               &node->data.variable.hops, &node->data.variable.slot);
        return;

    case IR_LET: {
        IRNode *value = node->data.let.value;
        resolve(value, chain);
        if (chain && chain->scope) {
            size_t slot = ir_scope_bind(chain->scope, node->data.let.var.name);
            if (slot_fits(slot)) {
                ir_scope_retain(chain->scope);
                node->data.let.scope = chain->scope;
                node->data.let.slot = (uint32_t)slot;
            }
        }
        /* A function bound straight to a Let is named after it, for the
         * profiler. */
        if (value && (value->kind == IR_FUNCTION || value->kind == IR_ASYNC_FUNCTION) &&
            !value->data.function.name && node->data.let.var.name)
            value->data.function.name = strdup(node->data.let.var.name);
        return;
    }

    case IR_ASSIGN:
        resolve(node->data.assign.value, chain);
        lookup(node->data.assign.var.name, chain, &node->data.assign.scope, &node->data.assign.hops,
               &node->data.assign.slot);
        return;

    case IR_BLOCK: {
        bool binds = false;
        for (size_t i = 0; i < node->data.block.num_stmts && !binds; i++)
            binds = node->data.block.stmts[i] && node->data.block.stmts[i]->kind == IR_LET;
        if (!binds) {
            resolve_all(node->data.block.stmts, node->data.block.num_stmts, chain);
            return;
        }
        IRScope *scope = ir_scope_new();
        node->data.block.scope = scope;
        RChain inner = {scope, chain, NULL};
        resolve_all(node->data.block.stmts, node->data.block.num_stmts, &inner);
        return;
    }

    case IR_IF_ELSE:
        resolve(node->data.if_else.cond, chain);
        resolve(node->data.if_else.then_branch, chain);
        resolve(node->data.if_else.else_branch, chain);
        return;

    case IR_MATCH:
        resolve(node->data.match.expr, chain);
        for (size_t i = 0; i < node->data.match.num_cases; i++) {
            IRMatchCase *mc = &node->data.match.cases[i];
            IRScope *scope = ir_scope_new();
            if (mc->bind.name) push_cell(&scope, mc->bind.name);
            mc->scope = scope;
            RChain inner = {scope, chain, NULL};
            resolve(mc->body, &inner);
        }
        return;

    case IR_WHILE:
        resolve(node->data.while_.cond, chain);
        resolve(node->data.while_.body, chain);
        return;

    case IR_FOR_ARRAY: {
        resolve(node->data.for_array.array, chain);
        IRScope *scope = ir_scope_new();
        push_cell(&scope, node->data.for_array.var.name);
        if (node->data.for_array.index_var.name)
            push_cell(&scope, node->data.for_array.index_var.name);
        node->data.for_array.scope = scope;
        RChain inner = {scope, chain, NULL};
        resolve(node->data.for_array.body, &inner);
        return;
    }

    case IR_FOR_SET: {
        resolve(node->data.for_set.set, chain);
        IRScope *scope = ir_scope_new();
        push_cell(&scope, node->data.for_set.var.name);
        node->data.for_set.scope = scope;
        RChain inner = {scope, chain, NULL};
        resolve(node->data.for_set.body, &inner);
        return;
    }

    case IR_FOR_DICT: {
        resolve(node->data.for_dict.dict, chain);
        IRScope *scope = ir_scope_new();
        push_cell(&scope, node->data.for_dict.key.name);
        push_cell(&scope, node->data.for_dict.val.name);
        node->data.for_dict.scope = scope;
        RChain inner = {scope, chain, NULL};
        resolve(node->data.for_dict.body, &inner);
        return;
    }

    case IR_FUNCTION:
    case IR_ASYNC_FUNCTION: {
        IRScope *scope = ir_scope_new();
        for (size_t i = 0; i < node->data.function.num_params; i++)
            push_cell(&scope, node->data.function.params[i].name);
        node->data.function.scope = scope;
        /* Closed until a read inside passes its call frame (lookup). A
         * capture the IR declares keeps it open whatever the body reads: the
         * beast2 encoder writes a closure's declared captures from its frame,
         * and a patch compares them there (values.c, captured). Unscoped, every
         * read passes it. */
        node->data.function.closed = node->data.function.num_captures == 0;
        RChain inner = {scope, chain, node};
        resolve(node->data.function.body, &inner);
        return;
    }

    case IR_CALL:
    case IR_CALL_ASYNC:
        resolve(node->data.call.func, chain);
        resolve_all(node->data.call.args, node->data.call.num_args, chain);
        return;

    case IR_PLATFORM:
        resolve_all(node->data.platform.args, node->data.platform.num_args, chain);
        return;

    case IR_BUILTIN:
        resolve_all(node->data.builtin.args, node->data.builtin.num_args, chain);
        return;

    case IR_RETURN:
        resolve(node->data.return_.value, chain);
        return;

    case IR_ERROR:
        resolve(node->data.error.message, chain);
        return;

    case IR_TRY_CATCH: {
        resolve(node->data.try_catch.try_body, chain);
        IRScope *scope = ir_scope_new();
        const char *msg = node->data.try_catch.message_var.name;
        const char *stack = node->data.try_catch.stack_var.name;
        uint32_t message_slot = msg && msg[0] ? push_cell(&scope, msg) : UINT32_MAX;
        uint32_t stack_slot = stack && stack[0] ? push_cell(&scope, stack) : UINT32_MAX;
        /* A catch frame left unscoped binds both by name: no slot stands. */
        node->data.try_catch.message_slot = scope ? message_slot : UINT32_MAX;
        node->data.try_catch.stack_slot = scope ? stack_slot : UINT32_MAX;
        node->data.try_catch.scope = scope;
        RChain inner = {scope, chain, NULL};
        resolve(node->data.try_catch.catch_body, &inner);
        resolve(node->data.try_catch.finally_body, chain);
        return;
    }

    case IR_NEW_ARRAY:
    case IR_NEW_SET:
        resolve_all(node->data.new_collection.items, node->data.new_collection.num_items, chain);
        return;

    case IR_NEW_DICT:
        resolve_all(node->data.new_dict.keys, node->data.new_dict.num_pairs, chain);
        resolve_all(node->data.new_dict.values, node->data.new_dict.num_pairs, chain);
        return;

    case IR_NEW_REF:
        resolve(node->data.new_ref.value, chain);
        return;

    case IR_NEW_VECTOR:
        resolve_all(node->data.new_vector.items, node->data.new_vector.num_items, chain);
        return;

    case IR_NEW_MATRIX:
        resolve_all(node->data.new_matrix.items, node->data.new_matrix.num_items, chain);
        return;

    case IR_STRUCT:
        resolve_all(node->data.struct_.field_values, node->data.struct_.num_fields, chain);
        return;

    case IR_GET_FIELD:
        resolve(node->data.get_field.expr, chain);
        return;

    case IR_VARIANT:
        resolve(node->data.variant.value, chain);
        return;

    case IR_WRAP_RECURSIVE:
    case IR_UNWRAP_RECURSIVE:
        resolve(node->data.recursive.value, chain);
        return;
    }
}

void ir_resolve_scopes(IRNode *root)
{
    resolve(root, NULL);
}
