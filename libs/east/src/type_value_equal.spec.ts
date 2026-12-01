/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * A pair of struct or variant type values found equal is not walked again.
 * A type value built in this process carries a type id, and equality is
 * answered and cached by it. One read off the wire carries none, and the type
 * checker meets the same pairs of them at node after node: one body of a
 * recursive type against another, wherever a value of it is wrapped. A pair is
 * remembered only if it was found equal with no pairing of recursive wrappers
 * entered, since a pairing makes more types equal and never fewer: such an
 * answer holds anywhere, and one found under a pairing holds only there.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { variant } from "./containers/variant.js";
import { IntegerType, StringType, StructType } from "./types.js";
import { toEastTypeValue, type EastTypeValue } from "./type_of_type.js";
import { isTypeValueEqual } from "./type_value_equal.js";

type Member = { name: string; type: EastTypeValue };

const Integer: EastTypeValue = variant("Integer", null);
const String_: EastTypeValue = variant("String", null);

/** The members `members`, each read of one counted in `counter`. */
function counting(members: Member[], counter: { reads: number }): Member[] {
  return new Proxy(members, {
    get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) counter.reads++;
      return Reflect.get(target, property, receiver) as unknown;
    },
  });
}

/** A recursive wrapper named `id` around `inner`. */
function wrapper(id: bigint, inner: EastTypeValue): EastTypeValue {
  return variant("Recursive", variant("wrapper", { id, inner }));
}

/** A reference to the wrapper named `id`. */
function ref(id: bigint): EastTypeValue {
  return variant("Recursive", variant("ref", id));
}

describe("a pair of type values found equal is not walked again", () => {
  for (const kind of ["Struct", "Variant"] as const) {
    test(`two ${kind.toLowerCase()} types with no type id are read once`, () => {
      const counter = { reads: 0 };
      const members = (): Member[] => [{ name: "a", type: Integer }, { name: "b", type: variant("Array", String_) }];
      const left: EastTypeValue = variant(kind, counting(members(), counter));
      const right: EastTypeValue = variant(kind, counting(members(), counter));

      assert.equal(isTypeValueEqual(left, right), true);
      const first = counter.reads;
      assert.ok(first > 0, "the first comparison reads the members");

      assert.equal(isTypeValueEqual(left, right), true);
      assert.equal(counter.reads, first);
    });
  }

  test("a pair found unequal is read again, and is unequal again", () => {
    const counter = { reads: 0 };
    const left: EastTypeValue = variant("Struct", counting([{ name: "a", type: Integer }], counter));
    const right: EastTypeValue = variant("Struct", counting([{ name: "a", type: String_ }], counter));

    assert.equal(isTypeValueEqual(left, right), false);
    const first = counter.reads;
    assert.equal(isTypeValueEqual(left, right), false);
    assert.ok(counter.reads > first);
  });

  test("what a pairing of wrappers made equal is not remembered outside it", () => {
    // Each body names its own wrapper: equal as the bodies of the two wrappers, and not on their own.
    const one: EastTypeValue = variant("Struct", [{ name: "next", type: ref(1n) }]);
    const two: EastTypeValue = variant("Struct", [{ name: "next", type: ref(2n) }]);

    assert.equal(isTypeValueEqual(wrapper(1n, one), wrapper(2n, two)), true);
    assert.equal(isTypeValueEqual(one, two), false);
    assert.equal(isTypeValueEqual(wrapper(1n, one), wrapper(2n, two)), true);
  });

  test("what was found equal with no pairing holds under one", () => {
    const counter = { reads: 0 };
    const part = (): EastTypeValue => variant("Struct", counting([{ name: "x", type: Integer }], counter));
    const [left, right] = [part(), part()];
    assert.equal(isTypeValueEqual(left, right), true);
    const first = counter.reads;

    const one = wrapper(1n, variant("Struct", [{ name: "part", type: left }, { name: "next", type: ref(1n) }]));
    const two = wrapper(2n, variant("Struct", [{ name: "part", type: right }, { name: "next", type: ref(2n) }]));
    assert.equal(isTypeValueEqual(one, two), true);
    assert.equal(counter.reads, first);
  });

  test("a type value with a type id equals one with none, either way round", () => {
    const stamped = toEastTypeValue(StructType({ a: IntegerType, b: StringType }));
    const plain: EastTypeValue = variant("Struct", [{ name: "a", type: Integer }, { name: "b", type: String_ }]);
    const other: EastTypeValue = variant("Struct", [{ name: "a", type: Integer }]);

    assert.equal(isTypeValueEqual(stamped, plain), true);
    assert.equal(isTypeValueEqual(plain, stamped), true);
    assert.equal(isTypeValueEqual(stamped, other), false);
    assert.equal(isTypeValueEqual(other, stamped), false);
  });
});
