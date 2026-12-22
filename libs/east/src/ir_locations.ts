/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

import { equalFor } from "./comparison.js";
import { isVariant, variant } from "./containers/variant.js";
import { IRType, type IR } from "./ir.js";
import { UNKNOWN_LOC_ID } from "./location.js";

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

/** Structural IR equality, built on first use. */
let equalIR: ((a: IR, b: IR) => boolean) | undefined;

/**
 * Whether two IRs are one program: the same but for where each was written.
 *
 * @remarks
 * Every node of an IR names where it was written, so a function built from the
 * same source lines moved down their file, or by another release of a library
 * that builds it, is another IR, encodes to other bytes and has another hash.
 * This says whether it does the same: every node, name, type and literal
 * agrees, and no location is compared.
 *
 * It compares what the IRs say and not what they compute: two ways of writing
 * one result are two programs, and so is one whose variable is renamed. A
 * function held as a literal's value keeps its own locations, and is compared
 * with them.
 *
 * @param a - An IR
 * @param b - Another
 * @returns `true` when the two differ in their locations alone, or in nothing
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
  equalIR ??= equalFor(IRType) as (a: IR, b: IR) => boolean;
  const unplaced = (ir: IR): IR => mapLocIds(ir, () => UNKNOWN_LOC_ID);
  return equalIR(unplaced(a), unplaced(b));
}
