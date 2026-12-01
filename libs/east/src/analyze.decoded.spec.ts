/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * Analysing IR read off the wire reads of a node's type what the node needs. A
 * type value decoded from beast2 carries no type id, so nothing the analyser
 * asks of one is answered by id: what it reads of a type, it reads. It once
 * copied the whole type of every struct, field, variant and match node, and
 * walked a recursive type's whole body at every node that wraps or unwraps a
 * value of it, so a function over a type as large as a UI component's took
 * seconds to compile after a round trip. The reads counted here are of the
 * members of the struct and variant types the IR carries: each further node
 * costs the same number of them however large the type under it.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType, East, IntegerType, OptionType, RecursiveType, StringType, StructType, VariantType,
  decodeBeast2For, encodeBeast2For, none, variant,
} from "./index.js";
import { analyzeIR } from "./analyze.js";
import { isVariant } from "./containers/variant.js";
import { IRType, type IR } from "./ir.js";
import { getTypeId } from "./types.js";

/** A recursive type of two cases, over a struct of `width` fields. */
function treeOf(width: number) {
  const Wide = StructType(Object.fromEntries(Array.from({ length: width }, (_, i) => [`f${i}`, OptionType(StringType)])));
  const Props = StructType({ a: OptionType(Wide), b: OptionType(Wide) });
  return RecursiveType(self => VariantType({
    branch: StructType({ props: Props, children: ArrayType(self) }),
    leaf: Props,
  }));
}

/**
 * The IR of a function that builds `count` values of {@link treeOf} and reads
 * each back, as beast2 gives it: a struct, a variant and a wrap to build one,
 * an unwrap, a match and a field read to read it.
 */
function decodedIR(count: number, width: number): IR {
  const Tree = treeOf(width);
  const fn = East.function([], IntegerType, ($) => {
    for (let i = 0; i < count; i++) {
      const tree = $.let(East.wrapRecursive(variant("branch", { props: { a: none, b: none }, children: [] }), Tree));
      $.let(tree.unwrap().match({ branch: (_$, branch) => branch.children.size(), leaf: (_$, _leaf) => 0n }));
    }
    return 0n;
  });
  return decodeBeast2For(IRType)(encodeBeast2For(IRType)(fn.toIR().ir)) as IR;
}

/**
 * Has every struct and variant type value under `ir` give its members through
 * a counter.
 *
 * @param ir - The IR, whose type values are changed in place
 * @returns The counter, which a read of any member adds to
 */
function countMemberReads(ir: IR): { reads: number } {
  const counter = { reads: 0 };
  // One counting array for one members array, so types that share one still do.
  const counted = new Map<object, object>();
  const seen = new Set<object>();
  const walk = (value: unknown): void => {
    if (value === null || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (isVariant(value) && (value.type === "Struct" || value.type === "Variant") && Array.isArray(value.value)) {
      const members: object = value.value;
      let counting = counted.get(members);
      if (counting === undefined) {
        counting = new Proxy(members, {
          get(target, property, receiver) {
            if (typeof property === "string" && /^\d+$/.test(property)) counter.reads++;
            return Reflect.get(target, property, receiver) as unknown;
          },
        });
        counted.set(members, counting);
      }
      value.value = counting;
      walk(members);
      return;
    }
    for (const child of Object.values(value)) walk(child);
  };
  walk(ir);
  return counter;
}

/** The member reads analysing {@link decodedIR} makes. */
function memberReads(count: number, width: number): number {
  const ir = decodedIR(count, width);
  const counter = countMemberReads(ir);
  analyzeIR(ir, []);
  return counter.reads;
}

/** What each value past the tenth adds to the reads, for a type of `width`. */
function readsPerValue(width: number): number {
  return (memberReads(40, width) - memberReads(10, width)) / 30;
}

describe("analysing IR read off the wire reads of a node's type what the node needs", () => {
  test("the IR's type values carry no type id, and it analyses", () => {
    const ir = decodedIR(3, 4);
    assert.equal(ir.type, "Function");
    assert.equal(getTypeId(ir.value.type), undefined);
    assert.equal(analyzeIR(ir, []).value.isAsync, false);
  });

  test("the members of a type are read: a wider type costs more reads once", () => {
    assert.ok(memberReads(10, 40) > memberReads(10, 2));
  });

  test("each further value costs the same reads, however wide the type under it", () => {
    const narrow = readsPerValue(2);
    assert.ok(narrow > 0, "a value's nodes read their own types' members");
    assert.equal(readsPerValue(40), narrow);
  });
});
