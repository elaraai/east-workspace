/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * What `East.Dict.collect` refuses as a function is built. What it does when
 * run is the Dict suite's to say, on every runtime.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { ArrayType, BlobType, DictType, East, FunctionType, IntegerType, NullType, OptionType, RecursiveType, RefType, StringType, StructType } from "../src/index.js";
import type { EastType } from "../src/index.js";

/** Builds a function that collects values of `type`. */
const collecting = (type: EastType) => East.function([], DictType(StringType, type), $ => {
  $.return(East.Dict.collect(StringType, type, () => {}));
});

describe("East.Dict.collect, as it is built", () => {
  test("values that hold a function or a Ref are refused: bytes keep neither's identity", () => {
    for (const type of [
      RefType(IntegerType),
      FunctionType([], NullType),
      ArrayType(StructType({ held: OptionType(RefType(IntegerType)) })),
      DictType(StringType, FunctionType([IntegerType], IntegerType)),
      RecursiveType(self => StructType({ run: FunctionType([], NullType), children: ArrayType(self) })),
    ]) {
      assert.throws(() => collecting(type), (error: unknown) => error instanceof TypeError
        && error.message.startsWith("East.Dict.collect holds its entries encoded, so their values hold no function and no Ref: got "));
    }
  });

  test("any other value is taken, a collection and a recursive one included", () => {
    for (const type of [
      BlobType,
      ArrayType(DictType(StringType, ArrayType(IntegerType))),
      RecursiveType(self => StructType({ name: StringType, children: ArrayType(self) })),
    ]) {
      assert.equal(collecting(type).toIR().ir.type, "Function");
    }
  });
});
