/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType, AsyncFunctionType, DictType, FunctionType, IntegerType, NeverType, OptionType,
  RecursiveType, RefType, SetType, StringType, StructType, VariantType, type EastType,
} from "../types.js";
import { assertJsonDescribable, assertJsonReadable } from "./json_form.js";

const Fn = FunctionType([], IntegerType);

/** `T` where each kind of type holds another. */
const HOLDERS: [string, (inner: EastType) => EastType][] = [
  ["an Array", inner => ArrayType(inner)],
  ["a Ref", inner => RefType(inner)],
  ["a Dict's values", inner => DictType(StringType, inner)],
  ["a Struct", inner => StructType({ a: IntegerType, b: inner })],
  ["a Variant", inner => VariantType({ a: IntegerType, b: inner })],
  ["an Option", inner => OptionType(inner)],
  ["a recursive type", inner => RecursiveType(self => StructType({ held: inner, next: OptionType(self) }))],
];

describe("which types have a JSON form", () => {
  test("a type of values alone is read and described, however it nests", () => {
    const Tree = RecursiveType(self => StructType({ tags: SetType(StringType), children: ArrayType(self) }));
    for (const type of [IntegerType, OptionType(StringType), Tree, DictType(StringType, ArrayType(Tree))]) {
      assertJsonReadable(type, "f");
      assertJsonDescribable(type, "f");
    }
  });

  test("a function is refused as the whole type and wherever one holds it", () => {
    for (const type of [Fn, AsyncFunctionType([], IntegerType), ...HOLDERS.map(([, hold]) => hold(Fn))]) {
      assert.throws(() => assertJsonReadable(type, "Json.next"), /^Error: Json\.next cannot read .* — it has no JSON form$/);
      assert.throws(() => assertJsonDescribable(type, "Json.schema"), /^Error: Json\.schema cannot describe .* — (Async)?Function has no JSON form$/);
    }
  });

  test("Never is refused as the whole type, and inside one only where it is to be described", () => {
    assert.throws(() => assertJsonReadable(NeverType, "Json.value"), /^Error: Json\.value cannot read \.Never — it has no JSON form$/);
    assert.throws(() => assertJsonDescribable(NeverType, "Json.schema"), /cannot describe \.Never — Never has no JSON form$/);
    for (const [name, hold] of HOLDERS) {
      assert.doesNotThrow(() => assertJsonReadable(hold(NeverType), "Json.value"), name);
      assert.throws(() => assertJsonDescribable(hold(NeverType), "Json.schema"), /Never has no JSON form$/, name);
    }
  });
});
