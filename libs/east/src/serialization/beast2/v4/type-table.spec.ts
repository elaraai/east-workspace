/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Dual-licensed under AGPL-3.0 and commercial license. See LICENSE for details.
 */

/**
 * The type table's builder writes every entry's parameters through one small
 * writer, and an entry new to the table keeps a copy of its own. An entry is a
 * few bytes. A writer for each, at a writer's default size, was 16 KB
 * allocated for every node of a type the builder walked, and 16 KB held by
 * every entry it kept: the parameters were a view of the writer's buffer.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ArrayType, DictType, FunctionType, IntegerType, OptionType, RecursiveType, SetType, StringType, StructType, VariantType,
  type EastType,
} from "../../../types.js";
import { toEastTypeValue } from "../../../type_of_type.js";
import { isTypeValueEqual } from "../../../type_value_equal.js";
import { BufferReader, BufferWriter } from "../../binary-utils.js";
import { TypeTableBuilder, readTypeTableSection, writeTypeTableSection } from "./type-table.js";

/** A type with an entry of every shape, several of them more than once. */
const Everything: EastType = RecursiveType(self => VariantType({
  leaf: StructType({ name: StringType, size: IntegerType, tags: SetType(StringType) }),
  node: StructType({
    children: ArrayType(self),
    byName: DictType(StringType, self),
    visit: FunctionType([self, IntegerType], OptionType(self)),
    // A member whose name is longer than the writer's first buffer.
    ["a".repeat(600)]: OptionType(StructType({ name: StringType, size: IntegerType })),
  }),
}));

describe("the type table's builder writes each entry through one writer", () => {
  test("an entry keeps its own bytes, and no more", () => {
    const builder = new TypeTableBuilder();
    builder.add(toEastTypeValue(Everything));

    assert.ok(builder.entries.length > 10, "the type has an entry for each of its distinct parts");
    for (const [index, entry] of builder.entries.entries()) {
      assert.equal(entry.params.byteOffset, 0, `entry ${index} starts its buffer`);
      assert.equal(entry.params.buffer.byteLength, entry.params.byteLength, `entry ${index} is the whole of its buffer`);
    }
  });

  test("an entry is as written after the entries that follow it", () => {
    const type = toEastTypeValue(Everything);
    const builder = new TypeTableBuilder();
    const root = builder.add(type);
    const section = new BufferWriter();
    writeTypeTableSection(root, builder.entries, section);

    const read = readTypeTableSection(new BufferReader(section.toUint8Array()));
    assert.equal(isTypeValueEqual(read.rootType, type), true);
  });

  test("a type added again writes nothing, and one that shares its parts writes only what is new", () => {
    const builder = new TypeTableBuilder();
    const root = builder.add(toEastTypeValue(Everything));
    const count = builder.entries.length;

    assert.equal(builder.add(toEastTypeValue(Everything)), root);
    assert.equal(builder.entries.length, count);

    // An array of the type is the entry its own `children` wrote.
    builder.add(toEastTypeValue(ArrayType(Everything)));
    assert.equal(builder.entries.length, count);

    builder.add(toEastTypeValue(SetType(IntegerType)));
    assert.equal(builder.entries.length, count + 1);
  });
});
