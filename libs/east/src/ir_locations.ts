/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { equalFor } from "./comparison.js";
import { isVariant, variant } from "./containers/variant.js";
import type { IR, IRLabel, ValueIR, VariableIR } from "./ir.js";
import { LiteralValueType, type LiteralValue } from "./type_of_type.js";

/**
 * The IR with every `loc_id` — each node's, each loop label's, each variable's —
 * replaced by what `f` gives for it, in one walk of the IR.
 *
 * @remarks
 * A loc_id names a stack in a source map, so an IR moved to another map has
 * each one replaced by where its stack stands there: as a link embeds an
 * imported function in its importer's map, and as an encode writes a closure
 * of another program into a blob's. Each node is rebuilt once, so a node the IR
 * shares — a parameter its body reads — stays shared. Types hold no locations,
 * and a Value node's value is data: both are kept as they stand.
 *
 * @param ir - The IR
 * @param f - The loc_id an id becomes; asked in the walk's order, which is the
 *   order the IR's nodes and their fields stand in
 * @returns The IR with its loc_ids replaced
 */
export function mapLocIds(ir: IR, f: (id: bigint) => bigint): IR {
  const done = new Map<object, unknown>();
  // A struct inside a node — a label, a case, a field, an entry — holds
  // child nodes and, for a label, a loc_id of its own.
  const child = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(child);
    if (isVariant(item)) return node(item as IR);
    if (item === null || typeof item !== "object") return item;
    const out: Record<string, unknown> = {};
    for (const [key, sub] of Object.entries(item)) out[key] = key === "loc_id" ? f(sub as bigint) : child(sub);
    return out;
  };
  const node = (n: IR): IR => {
    const hit = done.get(n);
    if (hit !== undefined) return hit as IR;
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(n.value as Record<string, unknown>)) {
      if (key === "loc_id") out[key] = f(item as bigint);
      else if (key === "type" || key === "type_parameters" || (n.type === "Value" && key === "value")) out[key] = item;
      else out[key] = child(item);
    }
    const result = variant(n.type, out) as IR;
    done.set(n, result);
    return result;
  };
  return node(ir);
}

/** The names declared so far where two programs are compared, each as the two spell it, the innermost last. */
type Names = (readonly [a: string, b: string])[];

/** Whether two names stand for one variable, or one loop: the innermost that either names is the other's too. */
function named(names: Names, x: string, y: string): boolean {
  for (let i = names.length - 1; i >= 0; i--) {
    const [a, b] = names[i]!;
    if (a === x || b === y) return a === x && b === y;
  }
  return x === y;
}

/**
 * What is read of each node that declares a name, and of a `Match`'s case, in
 * the order the names come into scope, with what each declares. What a nested
 * function captures is what its body reads, and is not read a second time.
 */
const DECLARING: Readonly<Record<string, readonly (readonly [field: string, declares?: "variable" | "loop"])[]>> = {
  Let: [["value"], ["variable", "variable"]],
  Function: [["parameters", "variable"], ["body"]],
  AsyncFunction: [["parameters", "variable"], ["body"]],
  TryCatch: [["try_body"], ["finally_body"], ["message", "variable"], ["stack", "variable"], ["catch_body"]],
  While: [["predicate"], ["label", "loop"], ["body"]],
  ForArray: [["array"], ["label", "loop"], ["key", "variable"], ["value", "variable"], ["body"]],
  ForSet: [["set"], ["label", "loop"], ["key", "variable"], ["body"]],
  ForDict: [["dict"], ["label", "loop"], ["key", "variable"], ["value", "variable"], ["body"]],
  case: [["case"], ["variable", "variable"], ["body"]],
};

/** What a node carries beside its program: where it was written, and what the analysis of a compiled one found (`AnalyzedIR`). */
const BESIDE: ReadonlySet<string> = new Set(["type", "loc_id", "isAsync"]);

/** For a list in a type, the last that it was found equal to: the nodes of a program share the lists of their types, and so do the functions of one file. */
const equalLists = new WeakMap<object, object>();

/** Whether two types are one to the letter, as the C runtime compares them: a recursive type's number, and its body too. */
function sameType(x: unknown, y: unknown): boolean {
  if (x === y) return true;
  if (x === null || y === null || typeof x !== "object" || typeof y !== "object") return false;
  if (isVariant(x)) return x.type === (y as variant).type && sameType(x.value, (y as variant).value);
  if (!Array.isArray(x)) return Object.keys(x).every((key) => sameType((x as Record<string, unknown>)[key], (y as Record<string, unknown>)[key]));
  if (equalLists.get(x) === y) return true;
  if (x.length !== (y as unknown[]).length || !x.every((part, i) => sameType(part, (y as unknown[])[i]))) return false;
  equalLists.set(x, y);
  return true;
}

/** Equality of the literals an IR holds, built on first use. */
let equalLiteral: ((a: LiteralValue, b: LiteralValue) => boolean) | undefined;

/**
 * Whether two IRs are one program: the same but for where each was written and
 * for what its variables and loops are named.
 *
 * @remarks
 * Every node of an IR names where it was written, so a function built from the
 * same source lines moved down their file, or by another release of a library
 * that builds it, is another IR, encodes to other bytes and has another hash.
 * And East names a variable by what it stands beside: one function is
 * `x => x + row` in one program and `x => x + row_2` in another. This says
 * whether the two do the same: every node, type and literal agrees, each
 * variable stands where the other's does, and no location is compared, nor
 * whether a variable is marked as captured, which only some builders write.
 *
 * It compares what the IRs say and not what they compute: two ways of writing
 * one result are two programs. The variables two functions capture correspond
 * in the order that each lists them in. The C runtime asks the same of two
 * functions (`east_ir_same`).
 *
 * @param a - An IR
 * @param b - Another
 * @returns `true` when the two differ in their locations and names alone, or in nothing
 *
 * @example
 * ```ts
 * const twice = () => East.function([IntegerType], IntegerType, ($, x) => x.multiply(2n));
 * const here = twice().toIR().ir;
 * const there = twice().toIR().ir; // written from another line
 * isSameProgram(here, there); // true
 * isSameProgram(here, East.function([IntegerType], IntegerType, ($, x) => x.multiply(3n)).toIR().ir); // false
 * ```
 */
export function isSameProgram(a: IR, b: IR): boolean {
  if (a === b) return true;
  const variables: Names = [];
  const loops: Names = [];

  const each = <T>(xs: readonly T[], ys: readonly T[], same: (x: T, y: T) => boolean): boolean =>
    xs.length === ys.length && xs.every((x, i) => same(x, ys[i]!));
  const declare = (x: VariableIR, y: VariableIR): boolean => variables.push([x.value.name, y.value.name]) > 0
    && x.value.mutable === y.value.mutable && sameType(x.value.type, y.value.type);

  // What a node or a struct in one holds, by its fields
  const holds = (declaring: (typeof DECLARING)[string] | undefined, x: object, y: object): boolean => {
    const p = x as Record<string, unknown>;
    const q = y as Record<string, unknown>;
    if (declaring === undefined) {
      return Object.keys(p).every((key) => BESIDE.has(key)
        || (key === "type_parameters" ? sameType(p[key], q[key])
          : key === "label" ? named(loops, (p[key] as IRLabel).name, (q[key] as IRLabel).name)
            : key === "statements" ? each(p[key] as IR[], q[key] as IR[], node) : part(p[key], q[key])));
    }
    return declaring.every(([key, declares]) => {
      if (declares === undefined) return part(p[key], q[key]);
      if (declares === "loop") return loops.push([(p[key] as IRLabel).name, (q[key] as IRLabel).name]) > 0;
      return Array.isArray(p[key]) ? each(p[key] as VariableIR[], q[key] as VariableIR[], declare) : declare(p[key] as VariableIR, q[key] as VariableIR);
    });
  };
  // What a field holds: a variable declared in it ends with it
  const part = (x: unknown, y: unknown): boolean => {
    if (Array.isArray(x)) return each(x, y as unknown[], part);
    if (x === null || typeof x !== "object") return x === y;
    const outer = variables.length;
    const same = isVariant(x) ? node(x as IR, y as IR) : holds("variable" in x ? DECLARING["case"] : undefined, x, y as object);
    variables.length = outer;
    return same;
  };
  const node = (x: IR, y: IR): boolean => {
    if (x.type !== y.type || !sameType(x.value.type, y.value.type)) return false;
    if (x.type === "Variable") return named(variables, x.value.name, (y as VariableIR).value.name);
    if (x.type === "Value") return (equalLiteral ??= equalFor(LiteralValueType))(x.value.value, (y as ValueIR).value.value);
    const outer = variables.length;
    const around = loops.length;
    const same = holds(DECLARING[x.type], x.value, y.value);
    // Every node ends the scope of what is declared in it, but a `Let`, which hands its variable on to the next statement
    if (x.type !== "Let") variables.length = outer;
    loops.length = around;
    return same;
  };

  // What a function captures is declared outside it
  if ((a.type === "Function" || a.type === "AsyncFunction") && a.type === b.type
    && !each(a.value.captures, (b as typeof a).value.captures, declare)) return false;
  return node(a, b);
}
