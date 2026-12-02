/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A function of a row, walked: whether an East function reads one of its
 * row's fields, told from its expression where it stands, never lowered on its
 * own (#1864). East lowers only a function that captures nothing, and a
 * function of a row may read a value bound in the block it was written in —
 * a page's choices, a threshold — which is no part of its row: a captured
 * value is a variable that is not the row, as one bound inside it is.
 *
 * The walk follows each East function called in place, each parameter given
 * the row holding it, and each variable bound to the row; a call it cannot
 * follow given the row — a platform function, or a function value it cannot
 * read — it reports as one it cannot see into, rather than guess. The row
 * taken whole anywhere else — handed to a builtin that prints, encodes, hashes
 * or compares it, held in a struct or a collection, or returned — reads every
 * field. Variables are told apart as the expression holds them, by the object
 * each is: the lowering that names them is what a captured value cannot pass.
 *
 * What a Plan holds its series' functions to over paged rows, and what holds
 * a kind's `rowKey` off the field its `keyField` names.
 *
 * @packageDocumentation
 */

import { Expr } from "@elaraai/east";

/** What a function of the row does: reads one of the fields asked after, or calls a function the walk cannot see into. */
export type RowRead = { readonly kind: "reads"; readonly field: string } | { readonly kind: "opaque" };

/** A node of an East expression, as the expression holds it before it is lowered. */
interface ExprNode {
    readonly ast_type: string;
    readonly [part: string]: unknown;
}

/** The kinds of node an East expression holds: what the walk treats as a node, and nothing else. */
const EXPR_NODES = new Set([
    "Error", "TryCatch", "Value", "Variable", "Let", "Assign", "As", "Function", "AsyncFunction", "Call", "CallAsync",
    "NewRef", "NewArray", "NewSet", "NewDict", "NewVector", "NewMatrix", "Struct", "GetField", "Variant", "Block",
    "IfElse", "Match", "UnwrapRecursive", "WrapRecursive", "While", "ForArray", "ForSet", "ForDict", "Return",
    "Continue", "Break", "Builtin", "Platform",
]);

/** A node's own parts that hold no expression: its kind, its type, its location, its type arguments, a loop's label. */
const NOT_EXPR = new Set(["ast_type", "type", "loc_id", "type_parameters", "label"]);

/** Whether a value is a node of an expression. */
function isNode(x: unknown): x is ExprNode {
    return typeof x === "object" && x !== null && typeof (x as { ast_type?: unknown }).ast_type === "string"
        && EXPR_NODES.has((x as { ast_type: string }).ast_type);
}

/** Whether a node is the row: a variable holding it, its node unwrapped, or it cast. */
function isRow(x: unknown, rows: ReadonlySet<object>): boolean {
    if (!isNode(x)) return false;
    if (x.ast_type === "Variable") return rows.has(x);
    if (x.ast_type === "UnwrapRecursive" || x.ast_type === "As") return isRow(x.value, rows);
    return false;
}

/** What a use of the row whole reads: every field asked after, the first of them named; nothing where none is asked after. */
function readsEvery(fields: ReadonlySet<string>): RowRead | undefined {
    const [field] = fields;
    return field === undefined ? undefined : { kind: "reads", field };
}

/** The first finding of a list of walks. */
function firstOf<T>(xs: readonly T[], walk: (x: T) => RowRead | undefined): RowRead | undefined {
    for (const x of xs) {
        const found = walk(x);
        if (found !== undefined) return found;
    }
    return undefined;
}

/** The nodes a part holds: itself, or those of an array or a plain object of them (a struct's fields, a match's cases, an if's branches). */
function nodesIn(x: unknown): unknown[] {
    if (isNode(x)) return [x];
    if (Array.isArray(x)) return x.flatMap(nodesIn);
    if (typeof x === "object" && x !== null) return Object.values(x).flatMap(nodesIn);
    return [];
}

/** A function's parameters, as the expression holds them. */
const parametersOf = (fn: ExprNode): readonly unknown[] => fn.parameters as readonly unknown[];

/**
 * Walks a node for a read of one of `fields` on the row, or a call the walk
 * cannot follow given the row.
 *
 * @param node - The node
 * @param rows - The variables holding the row, in scope: the nodes they are
 * @param fields - The fields asked after
 * @returns What it found; `undefined` for nothing
 */
function walk(node: unknown, rows: ReadonlySet<object>, fields: ReadonlySet<string>): RowRead | undefined {
    if (!isNode(node)) return undefined;
    switch (node.ast_type) {
        // A literal holds no expression.
        case "Value":
            return undefined;
        case "Variable":
            // The row reached here is taken whole: never a field read's struct, a call's argument followed into, or a
            // variable bound to it, which the cases below take before they walk on.
            return rows.has(node) ? readsEvery(fields) : undefined;
        case "GetField":
            if (isRow(node.struct, rows)) return fields.has(node.field as string) ? { kind: "reads", field: node.field as string } : undefined;
            return walk(node.struct, rows, fields);
        case "Platform": {
            const args = node.arguments as readonly unknown[];
            if (args.some((arg) => isRow(arg, rows))) return { kind: "opaque" };
            return firstOf(args, (arg) => walk(arg, rows, fields));
        }
        case "Call":
        case "CallAsync": {
            const fn = node.function;
            const args = node.arguments as readonly unknown[];
            // The row given as an argument is followed into the function below, or the call is one the walk cannot see into.
            const found = firstOf(args.filter((arg) => !isRow(arg, rows)), (arg) => walk(arg, rows, fields));
            if (found !== undefined) return found;
            // An East function called in place is followed into, each parameter given the row holding it.
            if (isNode(fn) && (fn.ast_type === "Function" || fn.ast_type === "AsyncFunction")) {
                const params = parametersOf(fn);
                const inner = new Set([...rows].filter((row) => !params.includes(row)));
                params.forEach((param, i) => { if (isNode(param) && isRow(args[i], rows)) inner.add(param); });
                return walk(fn.body, inner, fields);
            }
            // Any other function given the row is one the walk cannot see into.
            if (args.some((arg) => isRow(arg, rows))) return { kind: "opaque" };
            return walk(fn, rows, fields);
        }
        case "Function":
        case "AsyncFunction": {
            // A function's own parameters are none of the row's variables; what it captures keeps them.
            const params = parametersOf(node);
            return walk(node.body, new Set([...rows].filter((row) => !params.includes(row))), fields);
        }
        case "Block": {
            // A variable bound to the row holds it for the statements after.
            const scope = new Set(rows);
            for (const statement of node.statements as readonly unknown[]) {
                if (isNode(statement) && statement.ast_type === "Let" && isRow(statement.value, scope)) {
                    if (isNode(statement.variable)) scope.add(statement.variable);
                    continue;
                }
                const found = walk(statement, scope, fields);
                if (found !== undefined) return found;
            }
            return undefined;
        }
        default:
            return firstOf(Object.entries(node).filter(([part]) => !NOT_EXPR.has(part)).flatMap(([, held]) => nodesIn(held)),
                (held) => walk(held, rows, fields));
    }
}

/**
 * Walks a function of a row for a read of one of `fields` on the row, or a
 * call the walk cannot follow given the row: its expression where it stands,
 * so a function that reads a value bound in the block it was written in is
 * walked as one that captures nothing is (#1864).
 *
 * @param fn - The East function, reified: its first parameter is the row
 * @param fields - The fields asked after
 * @returns What it found; `undefined` for nothing
 */
export function rowReadIn(fn: unknown, fields: ReadonlySet<string>): RowRead | undefined {
    const ast = Expr.ast(fn as Expr) as unknown;
    if (!isNode(ast) || (ast.ast_type !== "Function" && ast.ast_type !== "AsyncFunction")) return undefined;
    const param = parametersOf(ast)[0];
    return isNode(param) ? walk(ast.body, new Set([param]), fields) : undefined;
}
